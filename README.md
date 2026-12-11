# 项目提示词 · Project prompt

给每个项目保存一段固定的系统提示词，会话一开始就自动带上。串口设备、设备 IP、调试顺序、编译命令这类每次都要重复输入的细节，只需要说一次。

## 安装

```bash
dsh plugin add dsh-project-rules
```

要求 dsh `^0.2.2-rc.5`（0.2.2 与 0.2.3-alpha 都可用）。装好并刷新窗口后，会话标题栏出现文档图标。

## 用法

### 图形界面

1. 打开任意会话，点会话标题栏右侧的文档图标（悬停提示「查看或编辑当前项目的系统提示词」）。新对话还没发第一条消息时标题栏工具区是收起的，入口换成输入框下方的「项目提示词」按钮。
2. 在文本框里编辑当前项目的提示词。
3. 「保存到项目」写进项目级内容，从这个项目的所有会话下一步起生效；「仅本次会话」只把当前文本应用到本会话，不改已保存内容。
4. 项目里已有内容时，「保存到项目」会先变成「确认替换（N 字）」，再点一次才覆盖。
5. 本会话存在临时改动时，面板顶部会显示提示和「撤销临时改动」。
6. 「删除项目提示词」需要再点一次确认；`Esc` 关闭；有未保存修改时，关闭操作会先提示，再关闭一次才丢弃。
7. `Cmd/Ctrl + Enter` 等同于「保存到项目」；内容与已保存的一致时不会重复写入。
8. 面板载入后如果 Agent 或另一个会话改动了同一段内容，保存时会提示「内容已在别处更新」，可选择载入最新内容或仍然覆盖。
9. 内容看起来像密码/密钥时，面板会给出提醒；提示词会随每次请求发送，请不要保存机密。

面板和 Agent 的 `project_prompt` 工具读写同一份数据，两边修改会立即互相可见。

### 对话里

在任意会话里直接说，例如：

- 「把这个项目的提示词记下来：串口 `/dev/ttyUSB0`，设备 IP `192.168.1.100`，烧录后先按复位再抓日志」——明确说“记下来 / 保存到项目 / 以后都用”，才会写给该项目的所有会话。
- 「这次调试串口改用 `/dev/ttyUSB1`，只对本次会话生效」——只改当前会话，不影响保存的项目内容。
- 「看一下现在的项目提示词」——分别显示已保存内容、本会话临时改动和最终生效内容。
- 「把 IP 改成 `192.168.1.101`，保存到项目」——Agent 会先读、再整段写入。
- 「删掉这个项目的提示词」——需要明确说“项目”，否则只撤销当前会话的临时改动。

Agent 通过 `project_prompt` 工具完成读写，也可以直接点名：

| 说法 | 效果 |
|---|---|
| `get` / 「看一下项目提示词」 | 显示已保存内容、本会话临时改动和最终生效内容 |
| `set` + `scope: session` | 替换当前会话的提示词，会话结束即丢弃（默认作用域） |
| `append` + `scope: session` | 在当前会话内容后追加一段，会话结束即丢弃 |
| `set` + `scope: project` | 整段替换并保存给该项目的所有会话；已有内容时必须确认（Agent 会先读一遍再带确认写入） |
| `append` + `scope: project` | 在已保存内容后追加一段 |
| `clear` + `scope: session` | 只撤销当前会话的临时改动 |
| `clear` + `scope: project` | 删除该项目保存的提示词 |
| `list` | 列出所有已保存的项目，并标出目录已不存在的条目 |

## 生效范围

- **项目**按工作目录向上找到最近的 `.git` 判定（worktree 的 `.git` 文件也算）；找不到标记时，工作目录本身即项目根。路径会做一次符号链接解析，同一目录的不同写法合并到同一条记录。
- 注入的是 **system prompt 的一个 section**，不是聊天消息：该项目的所有会话（包括之后开启的子代理会话）都会带上。
- 新建会话第一轮就生效；已在运行的会话在下一步请求时生效，会话日志里会出现一次系统提示词更新。
- 会话级改动只存在内存里，重启进程或会话结束后回到项目级内容；切换工作目录到别的项目时，原项目的临时改动自动失效。

## 存储

- 项目级内容保存在 `$DSH_HOME/project-prompts/state.json`（通常为 `~/.dsh/project-prompts/state.json`）。
- 文件是普通 JSON，可以在外部直接编辑。每次写入前会重新读取并合并，因此手动编辑或另一个进程刚写入的其它项目不会被覆盖。
- 文件格式错误时不会静默覆盖：下一次写入前会把它备份成 `state.json.corrupt-<时间戳>`。
- 会话级改动不落盘。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖插件行即可（默认值如下）：

```yaml
- id: project-prompt
  name: 'dsh-project-rules'
  config:
    maxChars: 12000
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxChars` | `12000` | 注入到系统提示词的最大字符数；超出时截断并附截断说明，`set`/`append` 超过时直接报错 |
| `stateFile` | `$DSH_HOME/project-prompts/state.json` | 项目级内容的存储文件 |

## 边界

- 不要保存密码、令牌等机密；提示词会进入每一轮请求的上下文。工具检测到类似凭据的文本只会提醒，不会回显内容，也不会阻止保存。
- 提示词被注入为系统提示词的一部分，用户当前消息里的明确要求仍然优先。
- 一个项目只保存一段文本；同一项目需要多个版本时，用 `session` 作用域临时覆盖，或写进 `AGENTS.md`。
- 项目级 `set` 覆盖已有内容需要显式确认；`append` 不会触发确认。
- 链接的 worktree 与主仓库按各自目录分别保存，不会自动共享。
- 没有 `.git` 的子目录会被视为独立项目。

## English

Project prompt keeps one standing system prompt per project (the nearest directory with `.git`) and injects it into the system prompt of every session in that project — serial ports, device IPs, debug steps, build commands. Open the document icon in the session header to edit it in a panel, or ask the agent to read or change it: changes default to the current session only, and an explicit "save for the project" persists them for future sessions. Project text lives in `$DSH_HOME/project-prompts/state.json`; session-only changes are kept in memory. The `project_prompt` tool supports `get`, `set`, `append`, `clear`, and `list` with `scope: project | session`.
