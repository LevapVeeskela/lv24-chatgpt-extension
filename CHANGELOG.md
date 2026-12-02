# Changelog

## 0.10.1 — longer Desktop timeout and Codex session sync resilience

- EN: Increase `lv24.desktop.timeoutSeconds` maximum to 7200 seconds (2 hours) and automatically extend active Desktop streaming waits up to the configured deadline without replaying requests.
- RU: Максимальное значение `lv24.desktop.timeoutSeconds` увеличено до 7200 секунд (2 часа), а ожидание активного стриминга ChatGPT Desktop автоматически продлевается до дедлайна без повторной отправки запроса.
- Treat stale open Codex session files (no `mtime` update for over 30 seconds) as non-streaming so completed turns can still be synced after interruptions, and surface active sources and Codex session status in sync feedback and the Management view.
- Package `lv24-chatgpt-extension-0.10.1.vsix`.

## 0.10.0 — cross-client conversation synchronization and project rename

- Add a **Synchronize conversations** sidebar action and command, plus automatic 15-second idle polling.
- Read completed turns from ChatGPT Desktop through the existing loopback CDP bridge, optional ChatGPT Web through an explicitly configured loopback Chrome CDP port, and user-facing Codex Desktop/TUI session files. Internal `codex exec` and subagent sessions are excluded.
- Queue imported turns locally per workspace, deduplicate exact messages and merge external user/assistant context into the next successful ChatGPT, Codex or Orchestrator request. No request is replayed and Copilot's visible transcript is not rewritten.
- Reuse the same verified ChatGPT Desktop thread when externally appended turns can be anchored safely; otherwise start a bounded context handoff with the merged history.
- Keep synchronization read-only: no navigation, typing, send, stop-generation or approval actions. Skip active generations and unsent composer drafts.
- Harden response tracking against older turns materialized by Desktop history synchronization; still reject a missing baseline anchor or multiple unexpected new turns.
- Enrich the 45-second no-progress warning and diagnostics with response state metadata, and preserve the underlying cause of uncertain Desktop delivery.
- Rename the local project and GitHub repository to `lv24-chatgpt-extension`. Keep the VS Code extension identifier `lv24.lv24-codex-chatgpt` and vendor/model IDs stable for upgrade compatibility.

## 0.9.9 — Desktop streaming delivery and provider capability hardening

- EN: Capture the live `data-dil-response` renderer while ChatGPT Desktop is generating, group response content by verified turn, and recognize the completed turn state. Keep compatibility with the legacy `data-response-body` renderer.
- RU: Исправлена доставка ответа из нового потокового DIL-интерфейса ChatGPT Desktop: VS Code получает текст по мере генерации, ответ привязывается к проверенному ходу, а завершение определяется по состоянию хода. Сохранена поддержка старого DOM.
- 中文：修复 ChatGPT Desktop 新版 DIL 流式渲染的响应交付：生成期间持续读取文本，按已验证轮次关联响应，并识别轮次完成状态；保留旧版 DOM 兼容性。
- Declare an explicit zero-tool limit for ChatGPT, Work, Codex and Orchestrator providers; native agents continue to use their own tool runtimes.
- Increase the default Desktop completion timeout from 5 to 15 minutes (configurable range remains 30–1800 seconds); requests are never automatically replayed.
- Add DOM-level regression tests for live streaming, completion, legacy renderer compatibility and provider tool limits.

## 0.9.8 — automatic startup bootstrap (pre-release)

- EN: VS Code startup now checks ChatGPT Desktop CDP, starts Desktop only when closed (asks before restarting an already-open app), starts the official Remote Desktop Commander launcher only when no remote process is detected, warms the Codex catalog and runs a bounded read-only MCP probe in one trusted local workspace.
- RU: При запуске VS Code проверяется CDP ChatGPT Desktop; закрытое приложение запускается автоматически, уже открытое без bridge — только после подтверждения. Remote Desktop Commander запускается только при отсутствии удалённого процесса; прогревается каталог Codex и выполняется ограниченная read-only проверка MCP.
- 中文：VS Code 启动时检查 ChatGPT Desktop CDP；仅在应用关闭时自动启动，已打开但无桥接时需先确认重启。仅在未检测到远程进程时启动 Remote Desktop Commander，并预热 Codex 目录、执行有时限的只读 MCP 检查。
- Added **LV24: Connect All Services** for manual recovery and idempotent Remote Commander startup guarded by a cross-window lock.
- An unreachable local CDP endpoint now produces an actionable non-retriable bridge notice instead of a generic fetch failure that can trigger repeated Copilot model retries.
- Remote Commander process presence does not prove cloud registration; the launcher log is stored in extension global storage. No remote processes are terminated automatically.
- EN: Corrected the Activity Bar view-container identifier to satisfy VS Code manifest validation; the management view remains registered under its existing view ID.
- RU: Исправлен идентификатор контейнера Activity Bar: VS Code теперь может зарегистрировать панель LV24 ChatGPT Extension в боковой панели.
- 中文：修正 Activity Bar 视图容器标识符，使 VS Code 能正确注册 LV24 ChatGPT Extension 侧边栏。

## 0.9.7 — busy Desktop retry hotfix

- Explicit blocked/uncertain outcomes instead of retryable generic model exceptions for Desktop active-response and post-submission errors.
- Preserve failed diagnostics and unresolved journal records. 143 automated tests passed; actual Copilot retry behavior not live verified.
- Attachment hydration and cross-renderer synchronization are not fixed by this release.

## 0.9.6 — Desktop response delivery hardening

- Advisory selected-mode intent; manual mode-choice/dialog notification and same-turn waiting.
- Bind new turn key, group response blocks by turn, accept explicit completion independently of composer readiness, report delayed renderer text without replay.
- Desktop/web synchronization failure remains outside the bridge; no direct web fallback. Live confirmation and end-to-end synchronization repair not verified.

## 0.9.5 — native model controls and mode manager

- Native experimental context-size and reasoning controls for Chat/Work; stable LV24 context-budget command. Presets are operational estimates, not verified upstream limits.
- o200k_base estimation, adaptive response reserve, bounded literal decision excerpts and independent context rotation threshold.
- Guarded mode detection and switching; opt-in exact return navigation. Live ChatGPT–Codex–ChatGPT round trip verified; Work was not offered.
- RU: Настройки контекста и reasoning, адаптивный резерв, безопасное переключение режимов.
- 中文：上下文与推理设置、自适应预留、安全模式检测和切换。
- 135 automated tests passed. Native picker metadata forwarding confirmed in VS Code 1.148.0; visual picker E2E and navigation inside a task without the mode selector remain unverified.

## 0.9.4 — Desktop catalog visibility hotfix

- EN: Keep ChatGPT and Work visible on first install or discovery failure using explicitly unverified previously observed labels. Verified snapshots override the baseline; no prompt is submitted without exact mode and model checks. Picker discovery no longer blocks catalog enumeration.
- RU: Исправлено исчезновение моделей ChatGPT и Work при недоступности обнаружения. Доступность проверяется до отправки.
- 中文：修复首次安装或发现失败时桌面模型消失的问题；发送前验证模式和模型。

## 0.9.3 — separated model providers

- EN: Separate ChatGPT, ChatGPT Work, Codex and LV24 Orchestrator catalogs; live Desktop picker discovery and per-mode cache; exact mode checks; selected-transport Codex discovery and separate reasoning settings.
- RU: Четыре независимых провайдера, динамические каталоги, проверка режима и отдельный reasoning.
- 中文：四个独立提供者、动态模型目录、模式验证和独立推理设置。
- At 0.9.9 the repository was named lv24-agents; 0.10.0 renames it to lv24-chatgpt-extension. The VS Code extension ID, compatible model IDs and Apache-2.0 attribution remain stable.
- Live ordinary Chat and App Server catalogs verified. Work catalog requires discovery in that mode. No automatic mode switch. Experimental pre-release limitations remain.

## 0.9.2 — Apache-2.0 licensing

- EN: Adopt standard Apache-2.0, identify Levap Veeskela as original author in NOTICE and manifest, include license and attribution in VSIX.
- RU: Переход на Apache-2.0 с указанием первоначального автора Levap Veeskela в NOTICE и манифесте.
- 中文：采用 Apache-2.0，在 NOTICE 与扩展元数据中注明原作者 Levap Veeskela。
- Verified isolated-profile VSIX installation on VS Code 1.148.0 (exit 0). DEP0169 traced to upstream VS Code CLI gallery metadata lookup; documented in all three READMEs.
- Repository remains private. Previous release restrictions describe historical versions only. No runtime changes; existing pre-release limitations remain.

## 0.9.1 — documentation and release candidate

English / Русский / 简体中文

- EN: Three user guides, three agent guides, llms.txt discovery index, localized extension metadata and new PNG icon. Preserved earlier engineering notes in a historical document.
- RU: Три пользовательских руководства, три руководства для агентов, индекс llms.txt, локализованное описание расширения и новая PNG-иконка. Сохранена техническая история.
- 中文：三种语言的用户文档与智能体指南、llms.txt 索引、本地化扩展元数据和新 PNG 图标，保留技术历史。
- Private personal-use pre-release. Runtime behavior is unchanged from 0.9.0 except release metadata. Writer live success and full VS Code UI/restart/multi-window E2E are not established; do not consider this a stable 1.0.0.

## 0.9.0 — native management view

Connections, settings, request status/dependencies, estimated context and recovery. 112 automated tests passed; live CDP, App Server handshake and MCP repository preflight verified.

## 0.8.0 — experimental orchestration

Bounded DAG, parallel isolated analysis, synthesis, approved single-writer path and independent review. Live planning/parallel analysis/synthesis verified; Writer outcome unconfirmed.

## 0.7.0 — journal and recovery

Workspace-local metadata, manually maintained checkpoint and unresolved-task review. Live read-only GitHub fallback and matching HEAD verified; remote writes not tested.

## 0.6.0 / 0.5.1

MCP capability discovery and preflight; Desktop verified reuse and context rotation. Live rotation tested with artificial budget.

## 0.4.1 / 0.3.0 / 0.2.6

Native App Server streaming and server-confirmed interruption, common gateway/queue/session isolation, initial critical fixes.

See docs/technical-history-through-0.9.0.md for historical engineering detail.
