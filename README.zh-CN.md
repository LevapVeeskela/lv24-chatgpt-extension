<p align="center"><img src="resources/icon.png" alt="LV24 ChatGPT Extension" width="128"></p>

# LV24 ChatGPT Extension — VS Code 的 ChatGPT 与 Codex 集成

[English](README.md) · [Русский](README.ru.md) · **简体中文**

目前托管于私有仓库的非官方 VS Code 扩展，将原生 Codex 智能体和 Windows ChatGPT 桌面界面接入 VS Code Chat（包括兼容的 Copilot Chat 模型选择器）。管理传输方式、智能体编排、内部会话轮换及中断任务恢复，而无需重置用户可见的对话。

[发行版本](https://github.com/LevapVeeskela/lv24-chatgpt-extension/releases) · [智能体指南](AGENTS.zh-CN.md) · [技术历史](docs/technical-history-through-0.9.0.md)

> Apache-2.0 预发行版。与 OpenAI、Microsoft 或 GitHub 无官方关联。这不是通用模型 API，也不是绕过订阅、配额或服务限制的方式。请使用已授权的账户和工具，并遵守相关服务条款。

## 功能

| 功能 | 说明 |
| --- | --- |
| Codex CLI / App Server | 原生智能体执行、JSON-RPC 流式输出与取消；默认 CLI。 |
| ChatGPT Desktop | 实验性 Windows UI 桥接、验证模型选择、推理档位和稳定 Markdown 块流式输出。 |
| 桌面响应超时 | 最长支持 `7200` 秒（`2` 小时）；桌面流式输出在设定期限内可自动延长等待，不会重放请求。 |
| 对话同步 | 侧栏手动同步按钮与侧栏 Codex 会话状态显示，并在空闲时轮询 ChatGPT Desktop、可选 ChatGPT Web CDP 和用户 Codex Desktop 会话（包括陈旧会话日志恢复）。外部轮次会合并到下一次 LV24 请求，不会重放请求或改写 Copilot 可见历史。 |
| 上下文轮换 | 按模型和模式估算预算，必要时创建新内部会话并迁移有限历史；Copilot 可见对话不变。 |
| 仓库路由 | App Server 发现真实 MCP 工具，先验证 Desktop Commander，再验证 GitHub 仓库、分支和 HEAD；CLI/Desktop 使用智能体指令。 |
| 智能体编排 | Analysis 和 Implementation 虚拟模型；规划器、1–4 个分析智能体、依赖调度、综合与单个明确批准的写入智能体。 |
| 记忆与恢复 | 本地任务元数据、Git 检查点、用户维护的项目笔记和未解决任务。 |
| 启动连接初始化 | VS Code 启动后初始化 ChatGPT Desktop CDP、Remote Desktop Commander、Codex 模型目录和只读 MCP 检查。 |
| 管理面板 | LV24 ChatGPT Extension 原生侧边栏：连接诊断、角色设置、任务依赖、进度及估算上下文。 |

## 安装

要求：VS Code 1.146+、受信任的本地工作区；Codex 传输需要已授权并登录的 Codex CLI；可选 UI 桥接需要 Windows ChatGPT Desktop。模型与工具取决于账户和运行环境。

1. 从私有 [GitHub 发行版](https://github.com/LevapVeeskela/lv24-chatgpt-extension/releases) 获取 VSIX，或在本地构建。
2. 在 VS Code 执行 **Extensions: Install from VSIX...**，或运行：

```powershell
code --install-extension .\lv24-chatgpt-extension-0.10.1.vsix --force
```

3. 重新加载 VS Code，打开受信任的项目，并进入 Activity Bar 中的 **LV24 ChatGPT Extension**。
4. 默认情况下，如果 ChatGPT Desktop 已关闭，LV24 会使用本地 CDP 启动它；仅当未检测到运行中的远程进程时才启动官方 Remote Desktop Commander；预热 Codex 模型目录，并在打开一个受信任的本地工作区时执行有时限的只读 MCP 检查。
5. 如果 ChatGPT 已打开但没有 CDP，LV24 会先询问是否重启；请先保存草稿并结束活动响应。可使用 **LV24: Connect All Services** 手动重试。进程检测会避免重复启动 Remote Commander，但本身不能证明云端注册成功。CDP 必须仅监听回环地址，切勿向网络公开调试端口。

## 工作模式

- **Codex：** 原生编程智能体。App Server 支持流式输出、确认取消及只读 MCP 预检。默认拒绝额外权限。
- **Desktop：** 仅在完整可用历史和可见轮次标识匹配时继续会话；不匹配或达到预算阈值时创建内部新会话。
- **Orchestrator — Analysis：** 对传入上下文进行并行只读分析，然后综合结果。
- **Orchestrator — Implementation：** 实验功能，需要干净且受信任的 Git 根目录、单独授权、单个本地写入智能体和有限的独立审查。不自动提交、推送或合并。

编排选项是虚拟提供者模型，并非 Copilot 新增的原生模式。多次生成会消耗相应 Codex 配额。

## 对话同步

LV24 ChatGPT 侧栏提供 **同步对话** 按钮，也可从命令面板运行 **LV24: Synchronize Conversations**。该操作只读取历史记录，不会发送消息、切换对话、中断生成或重放请求。

默认每 15 秒在空闲时自动轮询，并且只导入已完成的轮次：
- **ChatGPT Desktop：** 使用现有本机 UI Bridge。
- **Codex Desktop / TUI：** 只读读取 `%USERPROFILE%\.codex\sessions` 中面向用户的会话记录；排除内部 `codex exec` 和子代理会话。
- **ChatGPT Web（可选）：** 将 `lv24.desktop.webDebugPort` 设置为本机 Chrome 远程调试端口，例如 `9223`。使用独立 Chrome 配置文件启动 `chrome.exe --remote-debugging-port=9223 --user-data-dir="%LOCALAPPDATA%\LV24\ChatGPTWebProfile"`，登录 ChatGPT，并确保端口仅绑定本机。该配置文件必须恰好打开一个 ChatGPT 标签页。默认值 `0` 表示禁用浏览器捕获。

检测到的外部用户消息和助手回答会暂存在当前 VS Code 工作区，并合并到下一次成功的 ChatGPT、Codex 或 Orchestrator 请求中。Copilot 历史中完全相同的消息会去重。VS Code Language Model API 不允许扩展改写 Copilot 的可见聊天记录；同步只更新下一次请求的上下文，不修改聊天 UI。如果来源仍在生成，或输入框中存在未发送草稿，则等待其空闲后再读取。

## 推荐设置

```json
{
  "lv24.codex.transport": "app-server",
  "lv24.codex.approvalMode": "deny",
  "lv24.desktop.reasoningLevel": "2",
  "lv24.desktop.stream": true,
  "lv24.desktop.timeoutSeconds": 900,
  "lv24.desktop.syncEnabled": true,
  "lv24.desktop.syncIntervalSeconds": 15,
  "lv24.desktop.webDebugPort": 0,
  "lv24.desktop.reuseVerifiedChat": true,
  "lv24.desktop.rotationThreshold": 0.75,
  "lv24.desktop.contextBudgets": {
    "chat:gpt-6.2": 48000,
    "chat:gpt-6": 32000,
    "chat:gpt-5.6-sol": 24000
  },
  "lv24.repository.fallbackEnabled": true,
  "lv24.repository.preflightEnabled": true,
  "lv24.memory.journalEnabled": true,
  "lv24.memory.includeCheckpoint": false,
  "lv24.orchestration.concurrency": 2
}
```

上下文预算是保守的运行估计，不是官方上下文窗口。实际令牌数和隐藏智能体状态不可见。不会静默截断当前请求；较旧历史可能被省略或以明确标记的原文摘录保留。推理档位：Chat 0–2，Work 0–3，current 保留当前选择。

在相应工作区设置 `lv24.repository.githubRepository` 为准确的 owner/repo，或由 App Server 从支持的 GitHub origin 推断。多设备时设置 `lv24.repository.desktopDeviceId`。每个运行环境必须具备已授权的连接；一处可用不代表其他环境可用。未经明确授权不得发布仓库。

在 lv24.orchestration 下的 plannerModel、workerModel、reviewerModel、writerModel 可分别指定已授权的 Codex 模型标识（默认 gpt-6.2-sol）。出现在目录中并不保证推理可用。

## 故障排查与限制

| 现象 | 处理方式 |
| --- | --- |
| Desktop 不可用 | 检查应用、网络、本地 CDP 和模式；运行 Check Connections。如果 127.0.0.1:9222 不可用，先保存未发送草稿，再运行 **Restart ChatGPT app with UI bridge**；该命令会关闭并重新打开 Desktop。不要绕过禁用的发送按钮。 |
| modelNotFound | 验证账户和模型，选择有权限的模型。不得自动重试已启动任务。 |
| GitHub 回退未确认 | 检查连接、仓库映射、工作树和 HEAD；不一致时先人工核对。 |
| 任务中断 | 使用 Review Unresolved Tasks，核对文件和 Git 状态后手动确认；不自动重放。 |
| 上下文超出预算 | 拆分输入或调整预算；历史迁移不保证完整保留所有细节。 |

UI 桥接依赖可能变化的桌面 DOM。稳定版 VS Code 提供者 API 不提供可靠的会话 ID；相同历史无法区分，需要严格隔离时关闭复用。不支持图像、二进制附件或宿主原生工具调用。发现 MCP 不等于具备写权限；原生智能体内部工具调用并非全部被拦截。只读配置经过检查，但不构成绝对的操作系统安全边界。避免其他窗口或人工并行写入。

任务日志保存本地元数据，不保存原始提示词或回答。用户维护的项目检查点仅在明确启用后发送给模型。这不是加密保管库。

## 开发与验证

```sh
npm ci
npm test
npm run package
```

使用 TypeScript、Node 测试运行器和 VSCE。实时冒烟测试需单独运行并使用授权账户，部分测试消耗配额。预发行版不代表所有集成已达到生产级稳定性。参见 [智能体指南](AGENTS.zh-CN.md)、[llms.txt](llms.txt)、[变更日志](CHANGELOG.md) 和 [技术历史](docs/technical-history-through-0.9.0.md)。

## 许可证与作者

Copyright © 2026 **[Levap Veeskela (LevapVeeskela)](https://github.com/LevapVeeskela)**，项目原作者。采用 [Apache-2.0](LICENSE) 许可证。根据第 4 条，再分发副本或衍生作品时须保留适用的版权和署名声明；参见 [NOTICE](NOTICE)。仓库目前仍为私有。许可证不授予第三方服务、商标或账户的使用权。

## VS Code 安装警告

VS Code 1.148.0 安装 VSIX 时可能产生 Node.js DEP0169（旧版 url.parse()）警告。使用 --trace-deprecation 在隔离配置中安装，确认警告来自 VS Code 自身 cliProcessMain.js 的扩展目录元数据查询，而不是本扩展。v0.9.2 安装成功（退出代码 0）。无需全局屏蔽警告或修改 VS Code 文件；请关注后续 VS Code 更新。

## 模型目录（0.9.3）

四个独立提供者：ChatGPT（普通桌面模式）、ChatGPT Work、Codex（动态 CLI/App Server 目录）与 LV24 Orchestrator（Analysis/Implementation）。Desktop 读取空闲状态下真实的模型选择菜单及可用性通知，不发送请求、不切换模式，也不显示禁用项。请手动打开每种桌面模式至少一次，并执行 **LV24: Refresh Models**。另一模式保留最近一次验证的目录并标记为 last detected；未发现的模式显示以前观察到的模型，并标记为未验证。提交前核对准确的模式和模型。旧隐藏别名仅在安全时继续可用；若旧选择不可用，请重新选择提供者。Chat 与 Work 分别设置推理档位（inherit/current/0–2 或 0–3）和 mode:model 上下文预算。Codex 目录来自所选传输；App Server model/list 不提供上下文长度，因此预算为估算值。首次发现失败时不显示静态备用目录。

实时发现失败时保留缓存；首次安装显示以前观察到的模型，但不保证可用。成功发现后替换初始目录，包括删除已移除的模型。Refresh Models 会报告发现失败。


## 模型菜单与自适应上下文（0.9.5）

点击 ChatGPT 或 ChatGPT Work 模型右侧箭头。兼容的 VS Code 可显示原生 **Context Size (LV24 estimate)** 和 **Thinking Effort** 选项。总预算预设：16K、24K、32K、48K、64K、128K、256K、400K、512K。通过 LV24 配置模型上下文预算或 LV24 ChatGPT Extension 侧栏的 Settings 可自定义 2,048–1,000,000。contextSize 表示输入预算，加声明的响应预留即为总预算。这些是运行估计，并非官方模型容量。可选最大值与内部轮换阈值独立，默认保守预算不变。不兼容时关闭 lv24.desktop.nativeModelPicker，使用 LV24 设置与各模式推理设置。原生字段属于仍在演进的 chatProvider API；已核实本机 VS Code 1.148.0 宿主实现，尚未完成可视界面 E2E。

使用 o200k_base 和安全余量估算普通文本令牌，对极大或异常输入采用保守回退。实际私有分词器和服务器压缩不可见。自适应预留根据最近验证的回答调整；保留当前请求，空间允许时保留明确标记的决策与测试原文摘录。诊断显示估算用量、总预算、有效输入上限、预留及推理档位。

Mode Manager：autoDetectMode 和 autoSwitchMode 默认开启。autoNavigateHome 需主动启用，因为未知界面无法保证没有隐藏任务。缺少切换器时通过可识别实时模型菜单确定 Chat/Work。仅在空闲界面选择准确可见的模式项，返回操作并不代表模式切换成功。不使用通用返回/历史导航，刷新目录不会切换模式。已通过顶部模式菜单验证 ChatGPT–Codex–ChatGPT 往返；测试菜单未提供 Work，尚未验证缺少切换器的任务界面。Codex App Server 独立运行。

不生成回答的可选诊断：node scripts/smoke-mode-manager.cjs --codex-roundtrip（桌面须空闲）。

## Chat 模式偏好与响应交付（0.9.6）

Desktop 请求明确声明 Chat/Work 偏好，而非操作授权。服务确认和工具审批仍须手动执行。检测到新轮次的明确模式选择控件或可见对话框时，VS Code 发出提示，并在配置超时内等待同一轮次。不自动确认或重发。收集器绑定新轮次标识，合并响应块，并在输入框不可用时接受明确完成的轮次。45 秒无新文本时提示可能延迟（包括正常思考）。若网页已完成而 Desktop 仍为 in_progress，请检查现有会话同步。桥接不读取网页会话。旧历史可压缩；当前文本除元数据规范化外保持完整。不支持非文本附件；文件引用不是文件内容。

## 桌面忙碌与不确定的提交（0.9.7）

若桌面界面报告正在生成响应，LV24 在导航或修改输入框之前阻止新提交。提供者返回明确的未完成通知，而不是可能触发 Copilot 传输重试的通用模型异常。尝试提交后发生错误时提示结果不确定，日志与诊断保留失败和恢复状态。这不保证跨扩展宿主或独立请求的去重。重发前检查原会话与仓库。粘贴文本附件读取及 Desktop/web 同步问题尚未解决。
