/**
 * Project prompt — Host half.
 *
 * One standing system prompt per project (a directory tree rooted at the
 * nearest `.git`), so embedded-device details such as serial ports, device IPs,
 * and debug steps stop being retyped in every session.
 *
 * Three views of one store:
 *   - `systemPrompt.section()` injects the effective text for the Session being
 *     assembled, so only sessions inside that project see it;
 *   - the `project_prompt` tool lets the model read and edit it mid-conversation;
 *   - `POST /project-prompt/api/<method>` backs the Web panel, which edits the
 *     same store and the same session overrides.
 *
 * Project-scope edits persist in `$DSH_HOME/project-prompts/state.json`;
 * a session-only edit lives in memory until the session ends. Writes re-read
 * the store first and merge, so two sessions or a manually edited file do not
 * clobber unrelated projects.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Loader row name. */
export const name = 'project-prompt'

/** Host services this plugin contributes to. */
export const inject = ['systemPrompt', 'tools']

/** State document version. */
const STATE_VERSION = 1

/** Default cap on the injected prompt, in characters. */
const DEFAULT_MAX_CHARS = 12000

/** Hard safety cap for the Config override. */
const MAX_CONFIGURED_CHARS = 200000

/** Cap on distinct saved projects, so a runaway run cannot grow the file forever. */
const MAX_PROJECTS = 200

/** Prompt section name; unique among installed plugins. */
const SECTION_NAME = 'project-prompt'

/** Section placement: just after the deployment persona, before tool sections. */
const SECTION_ORDER = 100

/** A state file larger than this is not parsed as JSON. */
const MAX_STATE_BYTES = 4 * 1024 * 1024

/** Prompt text longer than this is refused before it reaches the store. */
const MAX_CONTENT_CHARS = 200000

/** Cap on one panel request body. */
const MAX_BODY_BYTES = 256 * 1024

/** Panel route prefix, shared with `client.js`. */
const API_PATH = '/project-prompt/api'

/**
 * Owner gate for this panel API.
 *
 * dsh 0.2.3-alpha resolves a request Peer (`principal.kind`) and enforces
 * `auth: 'required'`; dsh 0.2.2 dispatches `handler(request, response)` only,
 * so `peer` is undefined there. On that runtime accept a request that comes
 * from this machine's loopback interface and was not forwarded by a proxy.
 */
function isOwnerRequest(peer, request) {
  if (peer !== undefined) return peer?.principal?.kind === 'owner'
  const address = request?.socket?.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const headers = request?.headers ?? {}
  return headers['x-forwarded-for'] === undefined && headers['forwarded'] === undefined
}

/** A warning that a project prompt may hold a credential; content is never echoed. */
const CREDENTIAL_HINT = /(password|passwd|passcode|密码|口令|secret|api[\s_-]?key|access[\s_-]?token|bearer\s|private[\s_-]?key|私钥)/i

/** Where users change maxChars and stateFile. */
const CONFIG_HINT = "raise `maxChars` on the `project-prompt` row of the profile's cordis.patch.yml"

/** A failed panel call carrying its HTTP status and wire code. */
class HttpError extends Error {
  /**
   * @param status - HTTP status.
   * @param code - wire error code.
   * @param message - human-readable detail.
   */
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Write one JSON response. */
function sendJson(response, status, value) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(value))
}

/** Read one JSON request body with a hard size cap. */
async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too-large', 'request body is too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'bad-json', 'request body must be JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'bad-json', 'request body must be a JSON object')
  }
  return parsed
}

/** Turn any thrown value into a wire-shaped error. */
function wireError(error) {
  if (error instanceof HttpError) return { code: error.code, message: error.message }
  if (error instanceof Error) {
    const code = typeof error.code === 'string' ? error.code : 'internal'
    return { code, message: error.message }
  }
  return { code: 'internal', message: String(error) }
}

/**
 * Resolve plugin configuration.
 * @param config - raw row configuration from `cordis.patch.yml`.
 * @returns resolved settings.
 */
function resolveSettings(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const requested = Number(raw.maxChars)
  const maxChars = Number.isFinite(requested) && requested >= 200
    ? Math.min(Math.floor(requested), MAX_CONFIGURED_CHARS)
    : DEFAULT_MAX_CHARS
  const configuredHome = process.env.DSH_HOME?.trim()
  const home = configuredHome !== undefined && configuredHome !== ''
    ? configuredHome
    : join(homedir(), '.dsh')
  const stateFile = typeof raw.stateFile === 'string' && raw.stateFile.trim() !== ''
    ? resolve(raw.stateFile.trim())
    : join(home, 'project-prompts', 'state.json')
  return { maxChars, stateFile }
}

/** An empty state document. */
function emptyState() {
  return { version: STATE_VERSION, projects: {} }
}

/**
 * Validate one stored project record.
 * @param value - parsed JSON value.
 * @returns a normalized record, or undefined when the value is malformed.
 */
function normalizeRecord(value) {
  if (value === null || typeof value !== 'object') return undefined
  if (typeof value.prompt !== 'string') return undefined
  const updatedAt = Number.isFinite(value.updatedAt) ? value.updatedAt : 0
  const title = typeof value.title === 'string' && value.title.trim() !== '' ? value.title : undefined
  return title === undefined ? { prompt: value.prompt, updatedAt } : { prompt: value.prompt, updatedAt, title }
}

/**
 * Read the durable store. A missing file is empty state; a malformed file is
 * reported to the caller and moved aside before the next successful write, so
 * user data is never silently overwritten.
 * @param file - absolute state file path.
 * @returns state plus any load diagnostics.
 */
function readState(file) {
  let raw
  try {
    const stats = statSync(file)
    if (!stats.isFile() || stats.size > MAX_STATE_BYTES) {
      return { state: emptyState(), corruptPath: file }
    }
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: emptyState() }
    return { state: emptyState(), loadError: error }
  }
  try {
    const parsed = JSON.parse(raw)
    const projects = {}
    if (parsed !== null && typeof parsed === 'object'
      && parsed.projects !== null && typeof parsed.projects === 'object') {
      for (const [key, value] of Object.entries(parsed.projects)) {
        const record = normalizeRecord(value)
        if (record !== undefined) projects[key] = record
      }
    }
    return { state: { version: STATE_VERSION, projects } }
  } catch {
    return { state: emptyState(), corruptPath: file }
  }
}

/** Resolve a path through symlinks when it exists. */
function canonicalPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Find the project root for a directory: the nearest ancestor containing
 * `.git` (a directory or worktree file), or the directory itself.
 * @param directory - session working directory.
 * @returns absolute, symlink-resolved project root.
 */
function projectRootFor(directory) {
  const start = canonicalPath(directory)
  let current = start
  for (;;) {
    try {
      statSync(join(current, '.git'))
      return current
    } catch {
      const parent = dirname(current)
      if (parent === current) return start
      current = parent
    }
  }
}

/**
 * Resolve the Session's working directory, preferring the working-directory
 * service so a mid-session change is honored.
 * @param ctx - plugin context.
 * @param session - Session being assembled.
 * @returns absolute directory, or undefined when unknown.
 */
function sessionDirectory(ctx, session) {
  if (session === undefined) return undefined
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory !== undefined) {
    try {
      const current = workingDirectory.get(session)
      if (typeof current === 'string' && current !== '') return current
    } catch {
      // Fall through to the Session header when the service cannot resolve it.
    }
  }
  const header = session.header
  return typeof header?.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
}

/** Trim a prompt to the configured injection budget. */
function clampPrompt(text, maxChars) {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[project prompt truncated at ${maxChars} characters]`
}

/** Human-readable project label. */
function projectTitle(root) {
  const name = basename(root)
  return name === '' ? root : name
}

/** ISO timestamp for a stored record, or "never". */
function timestampOf(record) {
  return record !== undefined && record.updatedAt > 0
    ? new Date(record.updatedAt).toISOString()
    : 'never'
}

/** A non-blocking warning when the text looks like it holds a credential. */
function credentialWarning(text) {
  return CREDENTIAL_HINT.test(text)
    ? ' This text looks like it may contain a credential; project prompts are sent with every request and to subagent sessions, so remove secrets from it.'
    : ''
}

/**
 * Plugin entry.
 * @param ctx - profile context.
 * @param config - row configuration.
 */
export function apply(ctx, config) {
  const settings = resolveSettings(config)
  const loaded = readState(settings.stateFile)
  let state = loaded.state
  let backupPerformed = false
  let writeQueue = Promise.resolve()

  /** Session-only changes: Session id → `{ root, replace?, extra? }`. */
  const sessionOverrides = new Map()

  /** Cache of directory → project root; cleared when the plugin unloads. */
  const projectRoots = new Map()

  /**
   * Cached project-root resolution for one directory.
   * @param directory - absolute directory.
   * @returns project root.
   */
  function resolveProjectRoot(directory) {
    const key = canonicalPath(directory)
    const cached = projectRoots.get(key)
    if (cached !== undefined) return cached
    const root = projectRootFor(key)
    projectRoots.set(key, root)
    return root
  }

  /** Current project root for one Session, or undefined when it has no directory. */
  function currentRootFor(session) {
    const directory = sessionDirectory(ctx, session)
    return directory === undefined ? undefined : resolveProjectRoot(directory)
  }

  /**
   * Persist the next complete state atomically, after archiving an unreadable
   * file once so its bytes remain recoverable.
   * @param next - state document to write.
   * @param corruptPath - file that was unreadable when the write began.
   */
  async function persist(next, corruptPath) {
    await mkdir(dirname(settings.stateFile), { recursive: true })
    if (corruptPath !== undefined) {
      const backup = `${corruptPath}.corrupt-${Date.now()}`
      try {
        await rename(corruptPath, backup)
        backupPerformed = true
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          throw new Error(`could not archive the unreadable state file at ${corruptPath}; fix or move it first: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const temporary = `${settings.stateFile}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      await rename(temporary, settings.stateFile)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {})
      throw error
    }
  }

  /**
   * Serialize writes, re-reading the store first so an edit made by another
   * session, another process, or a text editor is merged instead of lost.
   * @param mutate - synchronous transform from the current durable state.
   * @returns the state that was written.
   */
  function save(mutate) {
    const run = writeQueue.catch(() => {}).then(async () => {
      const fresh = readState(settings.stateFile)
      if (fresh.loadError !== undefined) {
        throw new Error(`could not read ${settings.stateFile}: ${fresh.loadError instanceof Error ? fresh.loadError.message : String(fresh.loadError)}`)
      }
      const next = mutate(fresh.state)
      if (next !== fresh.state) await persist(next, fresh.corruptPath)
      return next
    })
    writeQueue = run
    return run
  }

  /**
   * Effective prompt for one project in one session.
   * @param root - project root.
   * @param sessionId - Session id.
   * @returns effective text, its source, the saved text, and the applied session change.
   */
  function effectivePrompt(root, sessionId) {
    const record = state.projects[root]
    const stored = record?.prompt ?? ''
    const candidate = sessionId === undefined ? undefined : sessionOverrides.get(sessionId)
    const applied = candidate !== undefined && candidate.root === root ? candidate : undefined
    const sessionChange = applied?.replace ?? applied?.extra ?? ''
    if (applied?.replace !== undefined) {
      return { text: applied.replace, source: 'session', stored, sessionChange }
    }
    const parts = []
    if (stored !== '') parts.push(stored)
    if (applied?.extra !== undefined && applied.extra !== '') parts.push(applied.extra)
    const source = parts.length === 0 ? 'none' : applied?.extra !== undefined ? 'session' : 'project'
    return { text: parts.join('\n\n'), source, stored, sessionChange }
  }

  /**
   * One JSON-safe view shared by the tool and the panel.
   * @param session - live Session.
   * @param root - project root.
   * @returns the effective, saved, and session-only text with its metadata.
   */
  function makeView(session, root) {
    const current = currentRootFor(session)
    const effective = effectivePrompt(root, root === current ? session.id : undefined)
    const record = state.projects[root]
    return {
      project: root,
      title: projectTitle(root),
      source: effective.source,
      savedPrompt: effective.stored,
      sessionChange: effective.sessionChange,
      prompt: effective.text,
      updatedAt: record?.updatedAt ?? 0,
      maxChars: settings.maxChars,
    }
  }

  /** Saved projects, newest path order, with a flag for missing directories. */
  function savedProjects() {
    return Object.entries(state.projects)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([path, record]) => {
        let exists = true
        try {
          statSync(path)
        } catch {
          exists = false
        }
        return {
          path,
          title: record.title ?? projectTitle(path),
          chars: record.prompt.length,
          updatedAt: record.updatedAt,
          exists,
        }
      })
  }

  /**
   * Validate and apply an edit to the store or the current session.
   * @param session - live Session.
   * @param root - target project root.
   * @param input - action, scope, content, and confirmation.
   * @returns the new view and a human-readable note.
   */
  async function setPrompt(session, root, input) {
    const action = input.action === 'append' ? 'append' : 'set'
    const scope = input.scope === 'project' ? 'project' : 'session'
    const content = typeof input.content === 'string' ? input.content.trim() : ''
    if (content === '') throw new HttpError(400, 'content-required', 'content is required for set and append')
    if (content.length > MAX_CONTENT_CHARS) {
      throw new HttpError(400, 'content-too-long', `content is ${content.length} characters; the limit is ${MAX_CONTENT_CHARS}`)
    }
    if (content.length > settings.maxChars) {
      throw new HttpError(400, 'over-budget', `content is ${content.length} characters but maxChars is ${settings.maxChars}; shorten it or ${CONFIG_HINT}`)
    }
    const secretNote = credentialWarning(content)

    if (scope === 'session') {
      const previous = sessionOverrides.get(session.id)
      const base = previous?.root === root ? previous : undefined
      const currentChange = base?.replace ?? base?.extra ?? ''
      if (input.baseSessionChange !== undefined && currentChange !== input.baseSessionChange && input.force !== true) {
        throw new HttpError(409, 'stale', 'the session-only change was modified elsewhere; reload before saving')
      }
      const nextOverride = action === 'set'
        ? { root, replace: content }
        : base?.replace !== undefined
          ? { root, replace: `${base.replace}\n\n${content}` }
          : {
              root,
              extra: base?.extra === undefined || base.extra === ''
                ? content
                : `${base.extra}\n\n${content}`,
            }
      sessionOverrides.set(session.id, nextOverride)
      const view = makeView(session, root)
      if (view.prompt.length > settings.maxChars) {
        if (previous === undefined) sessionOverrides.delete(session.id)
        else sessionOverrides.set(session.id, previous)
        throw new HttpError(400, 'over-budget', `the resulting prompt would be ${view.prompt.length} characters but maxChars is ${settings.maxChars}; shorten it or ${CONFIG_HINT}`)
      }
      return {
        view,
        warning: secretNote === '' ? '' : 'credential',
        note: action === 'set'
          ? `Set a session-only prompt for this session (${content.length} characters); it applies from the next step. The saved project prompt is unchanged and applies again in other sessions.${secretNote}`
          : `Appended a session-only note for this session (${content.length} characters); it applies from the next step and is discarded when this session ends.${secretNote}`,
      }
    }

    let previousText = ''
    const next = await save((current) => {
      const existing = current.projects[root]
      previousText = existing?.prompt ?? ''
      const currentUpdatedAt = existing?.updatedAt ?? 0
      if (input.baseUpdatedAt !== undefined && currentUpdatedAt !== input.baseUpdatedAt && input.force !== true) {
        throw new HttpError(409, 'stale', 'the saved project prompt was modified elsewhere; reload before saving')
      }
      if (action === 'set' && existing !== undefined && existing.prompt.trim() !== '' && input.confirm !== true) {
        const preview = existing.prompt.length > 160 ? `${existing.prompt.slice(0, 160)}…` : existing.prompt
        throw new HttpError(409, 'confirm-required', `replacing the existing ${existing.prompt.length}-character project prompt requires confirmation. Review it first, then retry with confirm: true. Current text starts with ${JSON.stringify(preview)}`)
      }
      const prompt = action === 'set'
        ? content
        : existing === undefined || existing.prompt === ''
          ? content
          : `${existing.prompt}\n\n${content}`
      if (prompt.length > settings.maxChars) {
        throw new HttpError(400, 'over-budget', `the resulting prompt would be ${prompt.length} characters but maxChars is ${settings.maxChars}; shorten it or ${CONFIG_HINT}`)
      }
      if (existing === undefined && Object.keys(current.projects).length >= MAX_PROJECTS) {
        throw new HttpError(400, 'too-many-projects', `${MAX_PROJECTS} projects are already saved; clear one before adding another`)
      }
      return {
        version: STATE_VERSION,
        projects: {
          ...current.projects,
          [root]: { prompt, updatedAt: Date.now() },
        },
      }
    })
    state = next
    const view = makeView(session, root)
    const overrideNote = view.sessionChange === ''
      ? ''
      : ' This session still uses its session-only change, so the saved text applies here after you clear it.'
    const backupNote = backupPerformed ? ' The previous unreadable state file was kept beside it as a backup.' : ''
    const replacedNote = action === 'set' && previousText !== ''
      ? previousText === view.savedPrompt
        ? ' The saved text was already identical.'
        : ` It replaced the previous ${previousText.length}-character prompt.`
      : ''
    return {
      view,
      warning: secretNote === '' ? '' : 'credential',
      note: action === 'set'
        ? `Saved the project prompt for ${projectTitle(root)} (${root}) with ${view.savedPrompt.length} characters. It applies to every session in this project, starting with this session's next step, and persists across restarts.${replacedNote}${overrideNote}${backupNote}${secretNote}`
        : `Appended to the project prompt for ${projectTitle(root)} (${root}); it is now ${view.savedPrompt.length} characters and applies to every session in this project.${overrideNote}${backupNote}${secretNote}`,
    }
  }

  /**
   * Remove saved text or the current session's override.
   * @param session - live Session.
   * @param root - target project root.
   * @param scope - `project` or `session`.
   * @returns the new view and a human-readable note.
   */
  async function clearPrompt(session, root, scope) {
    if (scope === 'session') {
      const previous = sessionOverrides.get(session.id)
      const had = sessionOverrides.delete(session.id)
      const view = makeView(session, root)
      return {
        view,
        note: had
          ? `Removed this session's session-only change (${(previous?.replace ?? previous?.extra ?? '').length} characters). The saved project prompt applies again from the next step.`
          : 'No session-only change was set; nothing was removed.',
      }
    }
    let previousLength = 0
    const next = await save((current) => {
      const existing = current.projects[root]
      if (existing === undefined) return current
      previousLength = existing.prompt.length
      const projects = { ...current.projects }
      delete projects[root]
      return { version: STATE_VERSION, projects }
    })
    state = next
    const view = makeView(session, root)
    const overrideNote = view.sessionChange === ''
      ? ''
      : ' This session still uses its session-only change; clear that separately to return to the project default.'
    return {
      view,
      note: previousLength === 0
        ? `No saved project prompt exists for ${root}; nothing was removed.${overrideNote}`
        : `Deleted the saved ${previousLength}-character project prompt for ${projectTitle(root)} (${root}). It stops applying to this project's sessions from their next step.${overrideNote}`,
    }
  }

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    interpolate: false,
    text: (assembly) => {
      const session = assembly.session
      if (session === undefined) return ''
      const directory = sessionDirectory(ctx, session)
      if (directory === undefined) return ''
      const root = resolveProjectRoot(directory)
      const effective = effectivePrompt(root, session.id)
      if (effective.text.trim() === '') return ''
      const text = clampPrompt(effective.text, settings.maxChars)
      const lines = [
        `# Project instructions — ${projectTitle(root)} (${root})`,
        '',
        'Standing project context saved by the user for this project. Apply it when relevant; newer explicit user instructions take precedence. If the user supplies new standing details for this project, offer to save them with the project_prompt tool.',
      ]
      if (effective.source === 'session') {
        lines.push('', 'This session uses a session-only change to the saved project prompt.')
      }
      lines.push('', text)
      return lines.join('\n')
    },
  }), 'project-prompt: section')

  ctx.effect(() => () => { sessionOverrides.clear() }, 'project-prompt: session overrides')

  ctx.on('agent/disposed', ({ agent }) => {
    sessionOverrides.delete(agent.id)
  })

  const tool = {
    name: 'project_prompt',
    description: 'Read or update the standing project instructions that are injected into the system prompt of every session in this project. Use it when the user asks to remember project setup across sessions (debug steps, serial ports, device IPs, build commands), to adjust the instructions for the current session only, or to show what is saved. `scope: project` persists the text for every session of the project; `scope: session` (the default) changes only the current session and is forgotten when it ends. Read an existing project prompt with `get` before replacing it; a project-scope `set` over existing text requires `confirm: true`. The user can also edit the same store from the project prompt panel in the Web GUI session header. Never store passwords or other credentials.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['get', 'set', 'append', 'clear', 'list'],
          description: '`get` shows the effective prompt, `set` replaces saved text, `append` adds a paragraph, `clear` removes saved text, `list` shows saved projects.',
        },
        scope: {
          type: 'string',
          enum: ['project', 'session'],
          description: 'Where a change applies: `project` for every session in the project (use when the user wants it remembered for future sessions), `session` (default) for the current session only. Ignored by `get` and `list`.',
        },
        content: {
          type: 'string',
          description: 'Prompt text for `set` and `append`; required by both. Keep it concise and specific to this project.',
        },
        project: {
          type: 'string',
          description: 'Absolute project directory to target; defaults to the current session\'s project. `session` scope always targets the current session\'s project.',
        },
        confirm: {
          type: 'boolean',
          description: 'Must be `true` to replace an existing non-empty project prompt; call `get` first to review the current text.',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          scope: { type: 'string' },
          project: { type: 'string' },
          source: { type: 'string', enum: ['project', 'session', 'none'] },
          prompt: { type: 'string' },
          savedPrompt: { type: 'string' },
          sessionChange: { type: 'string' },
          projects: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string' },
                title: { type: 'string' },
                chars: { type: 'integer' },
                updated: { type: 'string' },
              },
              required: ['path', 'title', 'chars', 'updated'],
            },
          },
          note: { type: 'string' },
        },
        required: ['action', 'scope', 'project', 'source', 'prompt', 'savedPrompt', 'sessionChange', 'projects', 'note'],
      },
      render: (_args, value) => [{ type: 'text', text: String(value.note) }],
    },
    async execute(args, exec) {
      const input = args !== null && typeof args === 'object' ? args : {}
      const action = input.action
      if (!['get', 'set', 'append', 'clear', 'list'].includes(action)) {
        throw new Error(`project_prompt: unknown action "${String(action)}"`)
      }
      const scope = input.scope === 'project' ? 'project' : 'session'
      const session = exec.agent?.session
      if (session === undefined) {
        throw new Error('project_prompt needs a live session to resolve the current project')
      }
      const currentRoot = currentRootFor(session)

      if (action === 'list') {
        const projects = savedProjects()
        const lines = projects.map(entry => `- ${entry.path} — ${entry.chars} chars, updated ${timestampOf(entry)}${entry.exists ? '' : ' — directory no longer exists'}`)
        const note = projects.length === 0
          ? 'No project prompts are saved yet.'
          : `${projects.length} saved project prompt${projects.length === 1 ? '' : 's'}:\n${lines.join('\n')}`
        return {
          action,
          scope,
          project: currentRoot ?? '',
          source: 'none',
          prompt: '',
          savedPrompt: '',
          sessionChange: '',
          projects: projects.map(entry => ({
            path: entry.path,
            title: entry.title,
            chars: entry.chars,
            updated: timestampOf(entry),
          })),
          note,
        }
      }

      let targetRoot = currentRoot
      if (typeof input.project === 'string' && input.project.trim() !== '') {
        const requested = resolve(input.project.trim())
        if (action !== 'get') {
          let stats
          try {
            stats = statSync(requested)
          } catch {
            throw new Error(`project_prompt: project directory not found: ${requested}`)
          }
          if (!stats.isDirectory()) {
            throw new Error(`project_prompt: not a directory: ${requested}`)
          }
        }
        targetRoot = resolveProjectRoot(requested)
      }
      if (targetRoot === undefined) {
        throw new Error('project_prompt: the current session has no working directory, so the project is unknown')
      }

      if (scope === 'session' && (action === 'set' || action === 'append' || action === 'clear')) {
        if (currentRoot === undefined || targetRoot !== currentRoot) {
          throw new Error('project_prompt: session scope applies only to the current session\'s project; use project scope for another project')
        }
      }

      if (action === 'get') {
        const view = makeView(session, targetRoot)
        const record = state.projects[targetRoot]
        const parts = [
          record === undefined
            ? `No project prompt is saved for ${projectTitle(targetRoot)} (${targetRoot}).`
            : `Saved project prompt for ${projectTitle(targetRoot)} (${targetRoot}), updated ${timestampOf(record)}.`,
        ]
        parts.push(record === undefined || record.prompt === ''
          ? 'The saved project prompt is empty.'
          : clampPrompt(record.prompt, settings.maxChars))
        if (view.sessionChange !== '') {
          parts.push(`Session-only change for this session (not saved):\n\n${clampPrompt(view.sessionChange, settings.maxChars)}`)
        }
        parts.push(view.prompt.trim() === ''
          ? 'The effective prompt is empty.'
          : `Effective prompt for this session:\n\n${clampPrompt(view.prompt, settings.maxChars)}`)
        return {
          action,
          scope,
          project: targetRoot,
          source: view.source,
          prompt: view.prompt,
          savedPrompt: view.savedPrompt,
          sessionChange: view.sessionChange,
          projects: [],
          note: parts.join('\n\n'),
        }
      }

      if (action === 'clear') {
        const result = await clearPrompt(session, targetRoot, scope)
        return {
          action,
          scope,
          project: targetRoot,
          source: result.view.source,
          prompt: result.view.prompt,
          savedPrompt: result.view.savedPrompt,
          sessionChange: result.view.sessionChange,
          projects: [],
          note: result.note,
        }
      }

      const result = await setPrompt(session, targetRoot, { action, scope, content: input.content, confirm: input.confirm })
      return {
        action,
        scope,
        project: targetRoot,
        source: result.view.source,
        prompt: result.view.prompt,
        savedPrompt: result.view.savedPrompt,
        sessionChange: result.view.sessionChange,
        projects: [],
        note: result.note,
      }
    },
  }

  ctx.effect(() => ctx.tools.register(tool), 'project-prompt: tool')

  // -------------------------------------------------------------------------
  // Web panel API
  // -------------------------------------------------------------------------

  /** Resolve the Session a panel request names, or fail with a wire error. */
  function resolvePanelSession(payload) {
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
    if (sessionId === '') throw new HttpError(400, 'session-required', 'sessionId is required')
    const sessions = ctx.get('sessions')
    const session = sessions?.get(sessionId)
    if (session === undefined) throw new HttpError(404, 'session-not-live', 'this session is not live in the Host')
    return session
  }

  /** Current project root for a panel request, or fail. */
  function panelRoot(session) {
    const root = currentRootFor(session)
    if (root === undefined) throw new HttpError(409, 'project-unknown', 'the session has no working directory')
    return root
  }

  const operations = {
    /** Read the panel view for one session. */
    state(payload) {
      const session = resolvePanelSession(payload)
      return { view: makeView(session, panelRoot(session)) }
    },
    /** Save project text or a session-only edit from the panel. */
    async save(payload) {
      const session = resolvePanelSession(payload)
      const root = panelRoot(session)
      const result = await setPrompt(session, root, {
        action: 'set',
        scope: payload.scope === 'project' ? 'project' : 'session',
        content: payload.content,
        confirm: payload.confirm === true,
        baseUpdatedAt: Number.isFinite(payload.baseUpdatedAt) ? payload.baseUpdatedAt : undefined,
        baseSessionChange: typeof payload.baseSessionChange === 'string' ? payload.baseSessionChange : undefined,
        force: payload.force === true,
      })
      return result
    },
    /** Remove saved project text or the session-only edit from the panel. */
    async clear(payload) {
      const session = resolvePanelSession(payload)
      const root = panelRoot(session)
      return clearPrompt(session, root, payload.scope === 'project' ? 'project' : 'session')
    },
    /** List every saved project. */
    list() {
      return {
        projects: savedProjects().map(entry => ({
          path: entry.path,
          title: entry.title,
          chars: entry.chars,
          updated: timestampOf(entry),
        })),
      }
    },
  }

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: API_PATH,
      auth: 'required',
      handler: async (request, response, peer) => {
        if (!isOwnerRequest(peer, request)) {
          sendJson(response, 403, { ok: false, error: { code: 'forbidden', message: 'owner access required' } })
          return
        }
        if (request.method !== 'POST') {
          response.setHeader('allow', 'POST')
          sendJson(response, 405, { ok: false, error: { code: 'method-error', message: 'POST only' } })
          return
        }
        let method = ''
        try {
          method = new URL(String(request.url), 'http://dsh.internal').pathname.slice(API_PATH.length).replace(/^\//, '')
        } catch {
          method = ''
        }
        const operation = method !== '' && !method.includes('/') && Object.hasOwn(operations, method)
          ? operations[method]
          : undefined
        if (typeof operation !== 'function') {
          sendJson(response, 404, { ok: false, error: { code: 'not-found', message: `unknown method "${method}"` } })
          return
        }
        try {
          const payload = await readJsonBody(request)
          const value = await operation(payload)
          sendJson(response, 200, { ok: true, value })
        } catch (error) {
          sendJson(response, error instanceof HttpError ? error.status : 500, { ok: false, error: wireError(error) })
        }
      },
    }), 'project-prompt: panel route')
  })

  if (loaded.loadError !== undefined) {
    const message = loaded.loadError instanceof Error ? loaded.loadError.message : String(loaded.loadError)
    ctx.logger?.warn?.(`project-prompt: could not read ${settings.stateFile}: ${message}`)
  }
}
