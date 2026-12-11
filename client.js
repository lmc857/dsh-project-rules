/**
 * Project prompt — Client half.
 *
 * A document button in the Session header utilities opens one modal editor for
 * the current project's standing system prompt:
 *
 *   - the textarea edits the draft;
 *   - "Save to project" writes it for every session in the project;
 *   - "This session only" applies the draft to the current session and leaves
 *     the saved project text alone;
 *   - a session-only change shows as a banner with its own revoke action;
 *   - deleting the saved project prompt asks for a second click.
 *
 * The panel and the model-facing `project_prompt` tool share the Host store
 * exposed at `POST /project-prompt/api/<method>`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-project-rules',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement

    /** Dictionary namespace. */
    const NS = 'projectPrompt'
    /** Host route prefix. */
    const API = 'project-prompt/api'

    // -----------------------------------------------------------------
    // Copy
    // -----------------------------------------------------------------

    const en = {
      'entry.label': 'Project prompt',
      'entry.tooltip': 'View or edit this project\'s system prompt',
      'panel.title': 'Project prompt',
      'panel.close': 'Close',
      'panel.loading': 'Loading…',
      'panel.loadError': 'Could not load the project prompt',
      'panel.retry': 'Retry',
      'panel.project': 'Project',
      'status.saved': 'Saved · {chars} chars · {time}',
      'status.empty': 'No project prompt saved yet',
      'status.sessionOnly': 'This session uses a temporary change',
      'field.label': 'Prompt content',
      'field.placeholder': 'Example:\nSerial /dev/ttyUSB0 at 115200 baud\nDevice IP 192.168.1.100\nDebug order: flash → reset → capture the serial log',
      'field.hint': 'Project text is injected into the system prompt of every session in this project. "This session only" affects just the current session.',
      'field.counter': '{chars} / {max} chars',
      'empty.hint': 'Nothing is saved yet. Record serial ports, IPs, and debug steps once and every later session starts with them.',
      'session.banner': 'A temporary change of {chars} chars is active in this session; the current session uses it instead of the saved text.',
      'session.revoke': 'Revoke temporary change',
      'action.saveProject': 'Save to project',
      'action.confirmReplace': 'Confirm replace ({chars} chars)',
      'action.saveSession': 'This session only',
      'action.delete': 'Delete project prompt',
      'action.confirmDelete': 'Confirm delete',
      'notice.savedProject': 'Saved to the project; applies from the next step in every session',
      'notice.savedSession': 'Applied to this session; takes effect from the next step',
      'notice.deleted': 'Deleted the saved project prompt',
      'notice.revoked': 'Revoked the temporary change',
      'notice.overLimit': 'Content exceeds the {max}-char limit; shorten it before saving',
      'notice.empty': 'Content is empty; use "Delete project prompt" to remove saved text',
      'notice.replaceHint': 'This project already has a prompt; click "Confirm replace" to overwrite it',
      'notice.closeUnsaved': 'Unsaved changes; close again to discard them',
      'notice.loadFailed': 'Could not reach the Host: {message}',
      'notice.saveFailed': 'Save failed: {message}',
      'notice.deleteFailed': 'Delete failed: {message}',
      'notice.revokeFailed': 'Revoke failed: {message}',
      'notice.confirmRequired': 'This project already has a prompt; click "Save to project" again to confirm replacing it',
      'notice.stale': 'The text changed elsewhere; reload it or overwrite it',
      'notice.sessionNotLive': 'This session is no longer live; close the panel and try again',
      'notice.projectUnknown': 'This session has no working directory, so its project is unknown',
      'notice.tooManyProjects': 'Too many projects are saved; delete one before adding another',
      'notice.overBudget': 'The text is too long; shorten it before saving',
      'notice.noChanges': 'The text already matches the saved project prompt',
      'notice.savedProjectWithSession': 'Saved to the project; this session still uses its temporary change',
      'stale.title': 'Changed elsewhere',
      'stale.body': 'Another session or the agent changed this text after the panel loaded it.',
      'stale.reload': 'Load latest',
      'stale.overwrite': 'Overwrite anyway',
      'warning.credential': 'This looks like a credential. Project text is sent with every request; remove secrets before saving.',
      'session.load': 'Load into editor',
      'action.saving': 'Saving…',
      'time.never': 'never',
    }

    const zh = {
      'entry.label': '项目提示词',
      'entry.tooltip': '查看或编辑当前项目的系统提示词',
      'panel.title': '项目提示词',
      'panel.close': '关闭',
      'panel.loading': '正在读取…',
      'panel.loadError': '读取项目提示词失败',
      'panel.retry': '重试',
      'panel.project': '项目',
      'status.saved': '已保存 · {chars} 字 · {time}',
      'status.empty': '尚未保存项目提示词',
      'status.sessionOnly': '本会话使用临时改动',
      'field.label': '提示词内容',
      'field.placeholder': '例如：\n串口 /dev/ttyUSB0，波特率 115200\n设备 IP 192.168.1.100\n调试顺序：烧录 → 复位 → 抓串口日志',
      'field.hint': '项目内容会进入该项目所有会话的 system prompt；「仅本次会话」只影响当前会话。',
      'field.counter': '{chars} / {max} 字',
      'empty.hint': '还没有保存项目提示词。串口、IP、调试步骤写一次，以后每个会话自动带上。',
      'session.banner': '本会话有 {chars} 字的临时改动，当前会话实际使用它，而不是已保存的内容。',
      'session.revoke': '撤销临时改动',
      'action.saveProject': '保存到项目',
      'action.confirmReplace': '确认替换（{chars} 字）',
      'action.saveSession': '仅本次会话',
      'action.delete': '删除项目提示词',
      'action.confirmDelete': '确认删除',
      'notice.savedProject': '已保存到项目，下一步起对该项目所有会话生效',
      'notice.savedSession': '已应用到本次会话，下一步起生效',
      'notice.deleted': '已删除项目提示词',
      'notice.revoked': '已撤销临时改动',
      'notice.overLimit': '内容超过 {max} 字上限，请精简后再保存',
      'notice.empty': '内容为空；要移除已保存内容请点「删除项目提示词」',
      'notice.replaceHint': '项目里已有提示词，点「确认替换」才会覆盖',
      'notice.closeUnsaved': '有未保存的修改，再次关闭将丢弃',
      'notice.loadFailed': '连接 Host 失败：{message}',
      'notice.saveFailed': '保存失败：{message}',
      'notice.deleteFailed': '删除失败：{message}',
      'notice.revokeFailed': '撤销失败：{message}',
      'notice.confirmRequired': '项目里已有提示词，再点一次「保存到项目」确认替换',
      'notice.stale': '内容已在别处更新，可载入最新内容或仍然覆盖',
      'notice.sessionNotLive': '这个会话已不在运行，请关闭面板后重试',
      'notice.projectUnknown': '当前会话没有工作目录，无法确定项目',
      'notice.tooManyProjects': '保存的项目数量已达上限，请先删除一个',
      'notice.overBudget': '内容超过长度上限，请精简后再保存',
      'notice.noChanges': '内容与已保存的项目提示词一致，无需保存',
      'notice.savedProjectWithSession': '已保存到项目；本会话仍在使用临时改动',
      'stale.title': '内容已在别处更新',
      'stale.body': '面板载入后，另一个会话或 AI 修改了这段内容。',
      'stale.reload': '载入最新内容',
      'stale.overwrite': '仍然覆盖',
      'warning.credential': '内容看起来像密钥或密码。项目提示词会随每次请求发送，请移除机密后再保存。',
      'session.load': '载入到编辑器',
      'action.saving': '保存中…',
      'time.never': '从未',
    }

    /** Replace `{name}` placeholders. */
    function format(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) => (
        Object.hasOwn(values ?? {}, key) ? String(values[key]) : match
      ))
    }

    /** Map one API failure to localized copy when the code is known. */
    function describeError(error, t, fallbackKey = 'notice.saveFailed') {
      const code = error instanceof ApiError ? error.code : ''
      const keys = {
        'session-not-live': 'notice.sessionNotLive',
        'project-unknown': 'notice.projectUnknown',
        'too-many-projects': 'notice.tooManyProjects',
        'over-budget': 'notice.overBudget',
        'confirm-required': 'notice.confirmRequired',
        'stale': 'notice.stale',
      }
      const key = keys[code]
      if (key !== undefined) return t(key)
      return format(t(fallbackKey), { message: error instanceof Error ? error.message : String(error) })
    }

    /** Format a stored timestamp for the status row. */
    function formatTime(timestamp, t) {
      if (typeof timestamp !== 'number' || timestamp <= 0) return t('time.never')
      try {
        return new Date(timestamp).toLocaleString()
      } catch {
        return t('time.never')
      }
    }

    // -----------------------------------------------------------------
    // Transport
    // -----------------------------------------------------------------

    /** A failed API call carrying the wire code. */
    class ApiError extends Error {
      constructor(code, message) {
        super(message)
        this.code = code
      }
    }

    /** Resolve one API method against the page's own directory. */
    function routeUrl(method) {
      const base = typeof document === 'undefined' ? 'http://dsh.internal/' : document.baseURI
      let url
      try {
        url = new URL(base)
      } catch {
        url = new URL('http://dsh.internal/')
      }
      url.hash = ''
      url.search = ''
      if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1)}`
      return new URL(`${API}/${method}`, url).href
    }

    /** Call one Host method and unwrap its value. */
    async function call(method, payload) {
      let response
      try {
        response = await fetch(routeUrl(method), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
          credentials: 'same-origin',
        })
      } catch (error) {
        throw new ApiError('network', error instanceof Error ? error.message : String(error))
      }
      const parsed = await response.json().catch(() => null)
      if (!response.ok || parsed === null || parsed.ok !== true) {
        throw new ApiError(parsed?.error?.code ?? 'http', parsed?.error?.message ?? `HTTP ${response.status}`)
      }
      return parsed.value
    }

    // -----------------------------------------------------------------
    // Panel store (shared by the header button and the overlay dialog)
    // -----------------------------------------------------------------

    function createPanelStore() {
      let state = { open: false, sessionId: null, trigger: null }
      const listeners = new Set()
      const publish = (patch) => {
        state = { ...state, ...patch }
        for (const listener of [...listeners]) listener()
      }
      return {
        get: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        toggle(sessionId, trigger) {
          if (state.open && state.sessionId === (sessionId ?? null)) publish({ open: false })
          else publish({ open: true, sessionId: sessionId ?? null, trigger: trigger ?? null })
        },
        close() {
          publish({ open: false })
        },
      }
    }

    const panel = createPanelStore()

    /** Read the shared panel snapshot. */
    function usePanel() {
      return React.useSyncExternalStore(panel.subscribe, panel.get, panel.get)
    }

    // -----------------------------------------------------------------
    // Styles
    // -----------------------------------------------------------------

    const CSS = `
      .dpp-root {
        position: fixed; inset: 0; z-index: 61; display: flex; align-items: center; justify-content: center;
        padding: 20px; font-family: inherit; color: var(--dsw-alias-label-primary, #1f2329);
      }
      .dpp-backdrop {
        position: absolute; inset: 0;
        background: rgba(0, 0, 0, 0.4);
        animation: dpp-fade 120ms ease-out;
      }
      .dpp-panel {
        position: relative; display: flex; flex-direction: column; width: min(660px, 100%);
        max-height: min(780px, calc(100vh - 40px)); overflow: hidden; outline: none;
        background: var(--dsw-alias-bg-overlay, #ffffff);
        border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.14));
        border-radius: var(--dsw-radius-lg, 14px);
        box-shadow: 0 18px 48px rgba(15, 23, 42, 0.2), 0 2px 8px rgba(15, 23, 42, 0.08);
        animation: dpp-rise 140ms ease-out; box-sizing: border-box;
      }
      @keyframes dpp-fade { from { opacity: 0; } to { opacity: 1; } }
      @keyframes dpp-rise { from { opacity: 0; transform: translateY(10px) scale(0.99); } to { opacity: 1; transform: none; } }
      @media (prefers-reduced-motion: reduce) {
        .dpp-backdrop, .dpp-panel { animation: none; }
      }
      @media (max-width: 560px) {
        .dpp-root { padding: 8px; align-items: flex-end; }
        .dpp-panel { width: 100%; max-height: calc(100vh - 16px); border-radius: var(--dsw-radius-lg, 14px); }
      }
      .dpp-head { display: flex; align-items: flex-start; gap: 11px; padding: 16px 12px 10px 16px; flex: none; }
      .dpp-headIcon {
        width: 30px; height: 30px; border-radius: 9px; flex: none;
        display: flex; align-items: center; justify-content: center;
        color: var(--dsw-alias-brand-primary, #2f6fed);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary, #2f6fed) 12%, transparent);
      }
      .dpp-headText { flex: 1; min-width: 0; padding-top: 1px; }
      .dpp-title { font-size: 14px; line-height: 20px; font-weight: 600; }
      .dpp-sub {
        margin-top: 2px; font-size: 12px; line-height: 17px;
        color: var(--dsw-alias-label-secondary, #646a73);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .dpp-iconBtn {
        width: 28px; height: 28px; border-radius: 7px; flex: none; border: 0; background: transparent;
        color: var(--dsw-alias-label-secondary, #646a73); cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .dpp-iconBtn:hover { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.05)); color: var(--dsw-alias-label-primary, #1f2329); }
      .dpp-iconBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
      .dpp-meta {
        display: flex; align-items: center; gap: 8px; padding: 0 16px 10px; flex: none;
        font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary, #646a73); min-width: 0;
      }
      .dpp-path {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;
      }
      .dpp-dot { width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: 0.5; flex: none; }
      .dpp-body {
        display: flex; flex-direction: column; gap: 10px; padding: 0 16px 12px;
        overflow-y: auto; flex: 1; min-height: 0;
      }
      .dpp-status { font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary, #646a73); }
      .dpp-statusValue { color: var(--dsw-alias-label-primary, #1f2329); font-weight: 500; }
      .dpp-banner {
        display: flex; align-items: flex-start; gap: 10px; padding: 9px 11px;
        font-size: 12px; line-height: 17px; border-radius: 9px;
        color: var(--dsw-alias-label-primary, #1f2329);
        background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.04));
        border: 0.5px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.1));
      }
      .dpp-bannerText { flex: 1; min-width: 0; }
      .dpp-bannerMeta {
        display: block; margin-top: 3px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px; color: var(--dsw-alias-label-secondary, #646a73);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .dpp-linkBtn {
        border: 0; background: transparent; padding: 0; cursor: pointer; flex: none;
        font: inherit; font-size: 12px; line-height: 17px; color: var(--dsw-alias-brand-primary, #2f6fed);
      }
      .dpp-linkBtn:hover { text-decoration: underline; }
      .dpp-linkBtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 2px; border-radius: 3px; }
      .dpp-field { display: flex; flex-direction: column; gap: 6px; min-height: 0; }
      .dpp-fieldHead { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
      .dpp-label { font-size: 12px; line-height: 17px; font-weight: 600; }
      .dpp-counter { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary, #646a73); font-variant-numeric: tabular-nums; }
      .dpp-counter[data-over="true"] { color: var(--dsw-alias-state-error-primary, #c0392b); }
      .dpp-textarea {
        width: 100%; box-sizing: border-box; min-height: 230px; max-height: 46vh; resize: vertical;
        padding: 11px 12px; border-radius: 9px; font-size: 13px; line-height: 1.65;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        color: var(--dsw-alias-label-primary, #1f2329);
        background: var(--dsw-alias-bg-layer-1, #ffffff);
        border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
        outline: none;
      }
      .dpp-textarea:focus { border-color: var(--dsw-alias-brand-primary, #2f6fed); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary, #2f6fed) 20%, transparent); }
      .dpp-textarea::placeholder { color: var(--dsw-alias-label-secondary, #646a73); opacity: 0.75; }
      .dpp-hint { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary, #646a73); }
      .dpp-hint[data-tone="error"] { color: var(--dsw-alias-state-error-primary, #c0392b); }
      .dpp-emptyHint { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary, #646a73); }
      .dpp-notice { font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-secondary, #646a73); min-height: 17px; }
      .dpp-warning {
        display: flex; gap: 8px; padding: 9px 11px; border-radius: 9px;
        font-size: 12px; line-height: 17px;
        color: var(--dsw-alias-state-warn-primary, #8a5a00);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #8a5a00) 10%, transparent);
        border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #8a5a00) 28%, transparent);
      }
      .dpp-stale {
        display: flex; flex-direction: column; gap: 7px; padding: 10px 11px; border-radius: 9px;
        font-size: 12px; line-height: 17px;
        background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.04));
        border: 0.5px solid var(--dsw-alias-state-warn-primary, #8a5a00);
      }
      .dpp-staleTitle { font-weight: 600; }
      .dpp-staleBody { color: var(--dsw-alias-label-secondary, #646a73); }
      .dpp-staleActions { display: flex; gap: 8px; flex-wrap: wrap; }
      .dpp-bannerActions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 4px; }
      .dpp-notice[data-tone="error"] { color: var(--dsw-alias-state-error-primary, #c0392b); }
      .dpp-notice[data-tone="success"] { color: var(--dsw-alias-state-success-primary, #2e7d32); }
      .dpp-foot {
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        padding: 12px 16px 14px; border-top: 0.5px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.1));
        background: var(--dsw-alias-bg-overlay, #ffffff); flex: none;
      }
      .dpp-footRight { display: flex; align-items: center; gap: 8px; margin-left: auto; }
      .dpp-btn {
        height: 30px; padding: 0 12px; border-radius: 8px; cursor: pointer;
        font: inherit; font-size: 12px; line-height: 1; white-space: nowrap;
        border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16));
        background: var(--dsw-alias-bg-layer-1, #ffffff);
        color: var(--dsw-alias-label-primary, #1f2329);
      }
      .dpp-btn:hover { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.05)); }
      .dpp-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
      .dpp-btn[disabled] { opacity: 0.5; cursor: default; }
      .dpp-btn[data-variant="primary"] {
        border-color: transparent;
        background: var(--dsw-alias-brand-primary, #2f6fed); color: #ffffff;
      }
      .dpp-btn[data-variant="primary"]:hover { filter: brightness(1.05); }
      .dpp-btn[data-variant="danger"] { color: var(--dsw-alias-state-error-primary, #c0392b); }
      .dpp-btn[data-variant="ghost"] { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary, #646a73); }
      .dpp-btn[data-variant="ghost"]:hover { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.05)); color: var(--dsw-alias-label-primary, #1f2329); }
      .dpp-entry {
        position: relative; width: 28px; height: 28px; border: 0; border-radius: 7px; background: transparent;
        color: var(--dsw-alias-label-secondary, #646a73); cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .dpp-entry:hover { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.05)); color: var(--dsw-alias-label-primary, #1f2329); }
      .dpp-entry[data-open="true"] { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.07)); color: var(--dsw-alias-brand-primary, #2f6fed); }
      .dpp-entry:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
      .dpp-hero-entry {
        display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
        border: 0.5px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.16)); border-radius: 14px;
        background: var(--dsw-alias-bg-layer-1, #ffffff);
        color: var(--dsw-alias-label-secondary, #646a73); cursor: pointer;
        font: inherit; font-size: 12px; line-height: 1; white-space: nowrap;
      }
      .dpp-hero-entry:hover { background: var(--dsw-alias-bg-layer-2, rgba(0, 0, 0, 0.05)); color: var(--dsw-alias-label-primary, #1f2329); }
      .dpp-hero-entry[data-open="true"] { border-color: var(--dsw-alias-brand-primary, #2f6fed); color: var(--dsw-alias-brand-primary, #2f6fed); }
      .dpp-hero-entry:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
      .dpp-loading { display: flex; align-items: center; gap: 8px; padding: 28px 0; color: var(--dsw-alias-label-secondary, #646a73); font-size: 12px; }
      .dpp-error { display: flex; flex-direction: column; gap: 10px; padding: 20px 0; font-size: 12px; }
      .dpp-errorText { color: var(--dsw-alias-state-error-primary, #c0392b); line-height: 18px; }
      .dpp-visuallyHidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    `

    /** One copy of the stylesheet per mounted root component. */
    function Styles() {
      return h('style', { 'data-dsh-project-prompt': '' }, CSS)
    }

    // -----------------------------------------------------------------
    // Icons
    // -----------------------------------------------------------------

    /** Terminal-prompt card, matching the plugin icon. */
    function PromptIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('rect', { x: 3.2, y: 4.2, width: 17.6, height: 15.6, rx: 2.6 }),
      h('path', { d: 'M3.2 8.4h17.6' }),
      h('path', { d: 'M6.8 11.8l2.3 2-2.3 2' }),
      h('path', { d: 'M11.8 15.8h3.6' }))
    }

    /** Close glyph. */
    function CloseIcon() {
      return h('svg', {
        width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true,
      }, h('path', { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9' }))
    }

    /** Trash glyph. */
    function TrashIcon() {
      return h('svg', {
        width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      }, h('path', { d: 'M3 4.5h10M6.2 4.5V3.2a1 1 0 0 1 1-1h1.6a1 1 0 0 1 1 1v1.3M4.2 4.5l.6 8a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8' }))
    }

    // -----------------------------------------------------------------
    // Editor
    // -----------------------------------------------------------------

    /**
     * One modal editor bound to the Session that opened it.
     * @param props - bound translate function, Session id, and close callback.
     */
    function Panel({ t, sessionId, onClose }) {
      const [phase, setPhase] = React.useState('loading')
      const [view, setView] = React.useState(null)
      const [draft, setDraft] = React.useState('')
      const [baseline, setBaseline] = React.useState('')
      const [loadError, setLoadError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [noticeTone, setNoticeTone] = React.useState('info')
      const [warning, setWarning] = React.useState(false)
      const [stale, setStale] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [confirmReplace, setConfirmReplace] = React.useState(false)
      const [confirmDelete, setConfirmDelete] = React.useState(false)
      const [closeArmed, setCloseArmed] = React.useState(false)
      const panelRef = React.useRef(null)
      const textareaRef = React.useRef(null)
      const tRef = React.useRef(t)
      tRef.current = t

      const load = React.useCallback(async () => {
        setPhase('loading')
        setLoadError(null)
        setNotice(null)
        setStale(null)
        setWarning(false)
        try {
          const value = await call('state', { sessionId })
          setView(value.view)
          setDraft(value.view.savedPrompt)
          setBaseline(value.view.savedPrompt)
          setPhase('ready')
        } catch (error) {
          setLoadError(describeError(error, tRef.current, 'notice.loadFailed'))
          setPhase('error')
        }
        // Only the Session identity should trigger a reload.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [sessionId])

      React.useEffect(() => { void load() }, [load])

      React.useEffect(() => {
        if (phase === 'ready') textareaRef.current?.focus()
        else panelRef.current?.focus()
      }, [phase])

      React.useEffect(() => {
        if (notice === null) return undefined
        const timer = setTimeout(() => setNotice(null), 4500)
        return () => clearTimeout(timer)
      }, [notice])

      // Armed confirmations expire so an old click cannot later discard text.
      React.useEffect(() => {
        if (!confirmReplace && !confirmDelete && !closeArmed) return undefined
        const timer = setTimeout(() => {
          setConfirmReplace(false)
          setConfirmDelete(false)
          setCloseArmed(false)
        }, 5000)
        return () => clearTimeout(timer)
      }, [confirmReplace, confirmDelete, closeArmed])

      const show = (message, tone = 'info') => {
        setNotice(message)
        setNoticeTone(tone)
      }

      const savedChars = view === null ? 0 : view.savedPrompt.length
      const sessionChars = view === null ? 0 : view.sessionChange.length
      const dirty = view !== null && draft !== baseline
      const projectDirty = view !== null && draft !== view.savedPrompt
      const overLimit = view !== null && draft.length > view.maxChars
      const canWrite = phase === 'ready' && !busy && draft.trim() !== '' && !overLimit
      const canWriteProject = canWrite && projectDirty

      const updateDraft = (next) => {
        setDraft(next)
        setConfirmReplace(false)
        setConfirmDelete(false)
        setCloseArmed(false)
        setStale(null)
        setWarning(false)
        setNotice(null)
      }

      const requestClose = () => {
        if (busy) return
        if (dirty && !closeArmed) {
          setCloseArmed(true)
          show(t('notice.closeUnsaved'), 'error')
          return
        }
        onClose()
      }

      const saveProject = async (force = false) => {
        if (view === null) return
        if (!canWrite) {
          if (overLimit) show(format(t('notice.overLimit'), { max: view.maxChars }), 'error')
          else if (draft.trim() === '') show(t('notice.empty'), 'error')
          return
        }
        if (!force && !projectDirty) {
          show(t('notice.noChanges'))
          return
        }
        const content = draft
        const replacing = view.savedPrompt.trim() !== ''
        if (replacing && !confirmReplace && !force) {
          setConfirmReplace(true)
          show(t('notice.replaceHint'))
          return
        }
        setBusy(true)
        setStale(null)
        setWarning(false)
        try {
          const value = await call('save', {
            sessionId,
            scope: 'project',
            content,
            confirm: force || replacing ? true : false,
            baseUpdatedAt: view.updatedAt,
            baseSessionChange: view.sessionChange,
            force: force === true,
          })
          setView(value.view)
          setDraft(value.view.savedPrompt)
          setBaseline(value.view.savedPrompt)
          setConfirmReplace(false)
          setConfirmDelete(false)
          setCloseArmed(false)
          setWarning(value.warning === 'credential')
          show(value.view.sessionChange === ''
            ? t('notice.savedProject')
            : t('notice.savedProjectWithSession'), 'success')
        } catch (error) {
          if (error instanceof ApiError && error.code === 'confirm-required') setConfirmReplace(true)
          if (error instanceof ApiError && error.code === 'stale') {
            setStale({ action: 'project' })
            show(t('notice.stale'), 'error')
          } else {
            show(describeError(error, t), 'error')
          }
        } finally {
          setBusy(false)
        }
      }

      const saveSession = async (force = false) => {
        if (view === null) return
        if (!canWrite) {
          if (overLimit) show(format(t('notice.overLimit'), { max: view.maxChars }), 'error')
          else if (draft.trim() === '') show(t('notice.empty'), 'error')
          return
        }
        const content = draft
        setBusy(true)
        setStale(null)
        setWarning(false)
        try {
          const value = await call('save', {
            sessionId,
            scope: 'session',
            content,
            baseUpdatedAt: view.updatedAt,
            baseSessionChange: view.sessionChange,
            force: force === true,
          })
          setView(value.view)
          setDraft(content.trim())
          setBaseline(content.trim())
          setConfirmReplace(false)
          setConfirmDelete(false)
          setCloseArmed(false)
          setWarning(value.warning === 'credential')
          show(t('notice.savedSession'), 'success')
        } catch (error) {
          if (error instanceof ApiError && error.code === 'stale') {
            setStale({ action: 'session' })
            show(t('notice.stale'), 'error')
          } else {
            show(describeError(error, t), 'error')
          }
        } finally {
          setBusy(false)
        }
      }

      const revokeSession = async () => {
        if (busy || view === null) return
        setBusy(true)
        try {
          const value = await call('clear', { sessionId, scope: 'session' })
          setView(value.view)
          setDraft(value.view.savedPrompt)
          setBaseline(value.view.savedPrompt)
          setConfirmReplace(false)
          setConfirmDelete(false)
          setCloseArmed(false)
          setStale(null)
          show(t('notice.revoked'), 'success')
        } catch (error) {
          show(describeError(error, t, 'notice.revokeFailed'), 'error')
        } finally {
          setBusy(false)
        }
      }

      const deleteProject = async () => {
        if (busy || view === null) return
        if (!confirmDelete) {
          setConfirmDelete(true)
          setConfirmReplace(false)
          return
        }
        setBusy(true)
        try {
          const value = await call('clear', { sessionId, scope: 'project' })
          setView(value.view)
          setDraft('')
          setBaseline('')
          setConfirmDelete(false)
          setConfirmReplace(false)
          setCloseArmed(false)
          setStale(null)
          show(t('notice.deleted'), 'success')
        } catch (error) {
          show(describeError(error, t, 'notice.deleteFailed'), 'error')
        } finally {
          setBusy(false)
        }
      }

      const loadSessionText = () => {
        if (busy || view === null) return
        setDraft(view.prompt)
        setBaseline(view.prompt)
        setConfirmReplace(false)
        setConfirmDelete(false)
        setCloseArmed(false)
        setStale(null)
        setNotice(null)
      }

      const handleKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          requestClose()
          return
        }
        if (event.key !== 'Tab' || panelRef.current === null) return
        const focusable = [...panelRef.current.querySelectorAll('button:not([disabled]), textarea, input, [href], select')]
          .filter(node => node.offsetParent !== null)
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (!focusable.includes(active)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
          return
        }
        if (event.shiftKey && active === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }

      const projectButtonLabel = busy
        ? t('action.saving')
        : confirmReplace
          ? format(t('action.confirmReplace'), { chars: draft.length })
          : t('action.saveProject')

      return h('div', { className: 'dpp-root' },
        h('div', { className: 'dpp-backdrop', 'aria-hidden': true, onClick: requestClose }),
        h('div', {
          className: 'dpp-panel',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dpp-title',
          'aria-busy': busy ? 'true' : 'false',
          tabIndex: -1,
          ref: panelRef,
          onKeyDown: handleKeyDown,
        },
        h('div', { className: 'dpp-head' },
          h('div', { className: 'dpp-headIcon' }, h(PromptIcon, { size: 17 })),
          h('div', { className: 'dpp-headText' },
            h('div', { className: 'dpp-title', id: 'dpp-title' }, t('panel.title')),
            h('div', { className: 'dpp-sub' }, view === null ? sessionId : view.title)),
          h('button', {
            type: 'button', className: 'dpp-iconBtn', title: t('panel.close'), 'aria-label': t('panel.close'),
            disabled: busy,
            onClick: requestClose,
          }, h(CloseIcon))),
        view === null ? null : h('div', { className: 'dpp-meta' },
          h('span', null, t('panel.project')),
          h('span', { className: 'dpp-dot' }),
          h('span', { className: 'dpp-path', title: view.project }, view.project)),
        h('div', { className: 'dpp-body' },
          phase === 'loading' ? h('div', { className: 'dpp-loading' }, t('panel.loading')) : null,
          phase === 'error' ? h('div', { className: 'dpp-error' },
            h('div', { className: 'dpp-errorText' }, loadError ?? t('panel.loadError')),
            h('div', null, h('button', {
              type: 'button',
              className: 'dpp-btn',
              disabled: busy,
              onClick: () => { void load() },
            }, t('panel.retry')))) : null,
          phase === 'ready' && view !== null ? h(React.Fragment, null,
            h('div', { className: 'dpp-status' },
              savedChars === 0
                ? t('status.empty')
                : h('span', { className: 'dpp-statusValue' }, format(t('status.saved'), {
                    chars: savedChars,
                    time: formatTime(view.updatedAt, t),
                  }))),
            sessionChars > 0 ? h('div', { className: 'dpp-banner' },
              h('div', { className: 'dpp-bannerText' },
                format(t('session.banner'), { chars: sessionChars }),
                h('span', { className: 'dpp-bannerMeta' }, view.sessionChange.split('\n')[0].slice(0, 160)),
                h('div', { className: 'dpp-bannerActions' },
                  h('button', {
                    type: 'button', className: 'dpp-linkBtn', disabled: busy,
                    onClick: loadSessionText,
                  }, t('session.load')),
                  h('button', {
                    type: 'button', className: 'dpp-linkBtn', disabled: busy,
                    onClick: () => { void revokeSession() },
                  }, t('session.revoke'))))) : null,
            stale !== null ? h('div', { className: 'dpp-stale' },
              h('div', { className: 'dpp-staleTitle' }, t('stale.title')),
              h('div', { className: 'dpp-staleBody' }, t('stale.body')),
              h('div', { className: 'dpp-staleActions' },
                h('button', {
                  type: 'button', className: 'dpp-btn', disabled: busy,
                  onClick: () => { void load() },
                }, t('stale.reload')),
                h('button', {
                  type: 'button', className: 'dpp-btn', 'data-variant': 'primary', disabled: busy,
                  onClick: () => { void (stale.action === 'project' ? saveProject(true) : saveSession(true)) },
                }, t('stale.overwrite')))) : null,
            warning ? h('div', { className: 'dpp-warning', role: 'status' }, t('warning.credential')) : null,
            h('div', { className: 'dpp-field' },
              h('div', { className: 'dpp-fieldHead' },
                h('label', { className: 'dpp-label', htmlFor: 'dpp-editor' }, t('field.label')),
                h('span', { className: 'dpp-counter', 'data-over': overLimit ? 'true' : 'false' },
                  format(t('field.counter'), { chars: draft.length, max: view.maxChars }))),
              h('textarea', {
                id: 'dpp-editor',
                className: 'dpp-textarea',
                value: draft,
                placeholder: t('field.placeholder'),
                'aria-label': t('field.label'),
                spellCheck: false,
                ref: textareaRef,
                onChange: (event) => updateDraft(event.target.value),
                onKeyDown: (event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    void saveProject()
                  }
                },
              }),
              savedChars === 0 && draft.length === 0 ? h('div', { className: 'dpp-emptyHint' }, t('empty.hint')) : null,
              overLimit ? h('div', {
                className: 'dpp-hint',
                'data-tone': 'error',
                role: 'status',
              }, format(t('notice.overLimit'), { max: view.maxChars })) : null,
              h('div', { className: 'dpp-hint' }, t('field.hint'))),
            h('div', { className: 'dpp-notice', 'data-tone': noticeTone, role: 'status' }, notice ?? '')) : null),
        phase === 'ready' && view !== null ? h('div', { className: 'dpp-foot' },
          savedChars > 0
            ? h('button', {
                type: 'button',
                className: 'dpp-btn',
                'data-variant': confirmDelete ? 'danger' : 'ghost',
                disabled: busy,
                onClick: () => { void deleteProject() },
              }, h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                h(TrashIcon),
                confirmDelete ? t('action.confirmDelete') : t('action.delete')))
            : h('span', null),
          h('div', { className: 'dpp-footRight' },
            h('button', {
              type: 'button',
              className: 'dpp-btn',
              disabled: !canWrite,
              onClick: () => { void saveSession() },
            }, busy ? t('action.saving') : t('action.saveSession')),
            h('button', {
              type: 'button',
              className: 'dpp-btn',
              'data-variant': 'primary',
              disabled: !canWriteProject,
              onClick: () => { void saveProject() },
            }, projectButtonLabel))) : null))
    }

    /** The modal editor for the Session that opened it. */
    function Dialog({ t, state }) {
      if (state.sessionId === null) return null
      return h(Panel, {
        key: state.sessionId,
        t,
        sessionId: state.sessionId,
        onClose: () => panel.close(),
      })
    }

    /** Frame-wide host that survives Session switches and restores focus. */
    function Overlay(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const state = usePanel()
      React.useEffect(() => {
        if (!state.open) return undefined
        const trigger = state.trigger
        return () => {
          if (trigger instanceof HTMLElement) trigger.focus()
        }
      }, [state.open])
      if (!state.open || typeof document === 'undefined') return null
      return createPortal(h(React.Fragment, null,
        h(Styles),
        h(Dialog, { t, state })), document.body)
    }

    /** Session header entry that opens the editor for this Session. */
    function HeaderEntry(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const state = usePanel()
      const sessionId = props.sessionId ?? null
      const open = state.open && state.sessionId === sessionId
      React.useEffect(() => {
        if (state.open && state.sessionId !== sessionId) panel.close()
      }, [state.open, state.sessionId, sessionId])
      return h(React.Fragment, null,
        h(Styles),
        h('button', {
          type: 'button',
          className: 'dpp-entry',
          'data-open': open ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          title: t('entry.tooltip'),
          'aria-label': t('entry.label'),
          onClick: (event) => panel.toggle(sessionId, event.currentTarget),
        }, h(PromptIcon, { size: 16 })))
    }

    /**
     * New-conversation entry. While a Session has no message yet, the header
     * renders with its chrome hidden, so the header entry is not mounted; this
     * one sits in the hero options row under the composer instead.
     */
    function HeroEntry(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const state = usePanel()
      const sessionId = props.sessionId ?? null
      const open = state.open && state.sessionId === sessionId
      React.useEffect(() => {
        if (state.open && state.sessionId !== sessionId) panel.close()
      }, [state.open, state.sessionId, sessionId])
      return h(React.Fragment, null,
        h(Styles),
        h('button', {
          type: 'button',
          className: 'dpp-hero-entry',
          'data-open': open ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          title: t('entry.tooltip'),
          'aria-label': t('entry.label'),
          onClick: (event) => panel.toggle(sessionId, event.currentTarget),
        },
        h(PromptIcon, { size: 14 }),
        h('span', null, t('entry.label'))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'project-prompt: zh copy')
        ctx.effect(() => ctx.locale.register(NS, 'en', en), 'project-prompt: en copy')
        for (const other of ['de', 'es', 'fr', 'ja', 'pt', 'ru']) {
          ctx.effect(() => ctx.locale.register(NS, other, en), `project-prompt: ${other} copy`)
        }

        const t = ctx.locale.bind(NS)

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'project-prompt',
          order: 14,
          label: () => t('entry.label'),
          locale: NS,
        }, HeaderEntry))

        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'project-prompt.hero',
          order: 20,
          label: () => t('entry.label'),
          locale: NS,
        }, HeroEntry))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'project-prompt.dialog',
          order: 31,
          label: () => t('panel.title'),
          locale: NS,
        }, Overlay))
      },
    }
  },
})
