# Changelog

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
- Repository renamed to lv24-agents; extension ID, existing compatible model IDs and Apache-2.0 attribution retained. Old selections may require reselection.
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
