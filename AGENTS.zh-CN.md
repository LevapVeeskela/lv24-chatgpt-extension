# LLM 智能体操作指南 — LV24 ChatGPT Extension

[English](AGENTS.md) · [Русский](AGENTS.ru.md) · [简体中文](AGENTS.zh-CN.md)

修改前阅读 package.json、本指南、相关源代码和测试。README 是用户概览；llms.txt 是索引；docs/technical-history-through-0.9.0.md 是历史资料。实现与清单才是事实来源。项目采用 Apache-2.0 许可证；保留适用的版权及署名声明。原作者：Levap Veeskela (LevapVeeskela)。仓库目前为私有，智能体不得未经授权更改可见性或代表所有者发布。

## 架构索引

| 模块 | 文件 |
| --- | --- |
| 激活与提供者 | src/extension.ts, src/codex/provider.ts, src/ui/provider.ts |
| 请求生命周期 | src/core/gateway.ts, request-coordinator.ts, session-manager.ts, src/message.ts |
| Codex 传输 | src/codex/cli.ts, app-server.ts, rpc.ts |
| 桌面桥接 | src/ui/app.ts, cdp.ts, response.ts, prompt.ts; src/core/desktop-route.ts |
| 上下文 | src/core/desktop-context.ts, context-compactor.ts, token-budget.ts |
| MCP/Git 路由 | src/core/mcp-capabilities.ts, repository-state.ts, repository-router.ts, repository-routing.ts, failover-manager.ts |
| 编排 | src/core/orchestration.ts, orchestrator.ts, orchestrator-route.ts, worker-isolation.ts |
| 记忆与诊断 | src/core/task-journal.ts, workspace-memory.ts, diagnostics-state.ts, connection-probe.ts, management-view.ts |

同一单元格中未写目录的文件位于前面的目录。tests/*.test.cjs 是自动测试；scripts/ 包含按需运行的实时冒烟测试。

## 不变量与边界

- 保持 vendor/model ID 和配置键兼容，不从首条消息推断稳定 Copilot 会话 ID。
- 资源队列必须等待清理完成再释放。不得自动重试已提交或结果不确定的操作；切换前先核对状态。
- Desktop：验证准确的模型和推理档位、受信任本地 CDP、空输入框及会话身份。使用近似预算，明确标记有限历史；不得静默截断当前请求或路径。
- 仓库：核实根目录、分支、HEAD、工作树与远端身份。优先授权的 Desktop Commander；仅在准确仓库、干净工作树和 HEAD 一致时回退 GitHub。发现工具不等于授权。未经批准不得发布、强制推送、合并或安装连接器。
- App Server 预检是确定性的，但不拦截所有原生工具调用；CLI/Desktop 仅传递指导指令。不得宣称绝对隔离。
- 编排：验证 DAG，限制并发，失败时取消同级任务并等待清理。分析智能体采用只读沙箱、never 审批及经验证的禁用 MCP 清单。Writer 需要明确批准及干净本地 Git 根目录；宿主不自动提交或推送。未跟踪文件未被完整审查。
- 日志仅保存本地元数据；诊断不得保存原始提示、回答、凭据、工具负载或 diff 内容。用户笔记只有明确启用才传入模型。
- 不提取认证凭据，不绕过配额或禁用控件，不将 CDP 暴露到网络，不宣称官方集成。

## 开发与发布

1. 检查 git status/HEAD，保留用户已有改动，核实仓库与目标分支。不确定的远程写入需要先对账。
2. 增加回归测试；运行 npm test、npm run package、git diff --check。干净依赖安装使用 npm ci；不得静默更改锁文件。
3. 实时冒烟测试需要授权账户，可能消耗配额。明确区分 mock 测试、协议检查和实际 UI E2E；不虚构结果。
4. 同步三种 README、AGENTS、package.nls 和 CHANGELOG；package.json 与锁文件版本一致，检查 VSIX 资产。
5. 只在授权的私有仓库发布。实验 Writer、多窗口及未验证 UI 不标记为稳定。确认本地/远端 HEAD、资产哈希，报告提交、标签、测试和阻塞项。

验收标准：传输、取消和隔离无回归；测试与文档符合实现；不提交凭据或临时文件；已授权变更提交并推送。明确报告不确定性。

## 模型目录不变量（0.9.3）

四个提供者：保留原 Codex/ChatGPT vendor ID，新增 Work/Orchestrator。不得重复显示旧别名。按模式分别缓存模型名称、通知和检查时间。不得自动切换桌面模式，或检查忙碌及含草稿的输入框。提交前验证准确模式和模型。CLI/App Server 目录须匹配所选传输，不编造静态备用列表。旧隐藏路由仅用于兼容。

Desktop 仅在没有验证目录时显示以前观察到的模型，并明确标记未验证；已验证目录必须完全替换初始列表。


## 模型设置与导航（0.9.5）

保持 vendor/model ID，验证 modelConfiguration/contextSize 和 reasoningEffort，并兼容 modelOptions。contextSize 为估算输入预算，加声明的预留得到总预算；轮换阈值独立。不宣称实际服务器容量或私有令牌数。优先准确模式菜单，再在空闲时使用明确允许的返回控件。提交前验证模式及输入框。不使用通用返回、缓存模式推断、目录刷新时自动切换或提交后重试。原生菜单字段为实验性，侧栏为稳定回退。
