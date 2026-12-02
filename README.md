<p align="center"><img src="resources/icon.png" alt="LV24 ChatGPT Extension" width="128"></p>

# LV24 ChatGPT Extension — ChatGPT & Codex for VS Code

**English** · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

A private, unofficial VS Code extension that brings native Codex agents and the Windows ChatGPT Desktop interface into VS Code Chat (including compatible Copilot Chat model pickers). Manage transports, orchestrate agent workflows, rotate internal chat context, and recover interrupted tasks without resetting your visible conversation.

[Releases](https://github.com/LevapVeeskela/lv24-chatgpt-extension/releases) · [Russian installation guide](INSTALLATION_RU.md) · [Agent instructions](AGENTS.md) · [Architecture / technical history](docs/technical-history-through-0.9.0.md)

> Apache-2.0 pre-release. Not affiliated with OpenAI, Microsoft or GitHub. This is not a model-only API, free subscription replacement or a way to bypass quotas. Use authorized accounts, tools and applicable service terms.

## Features

| Capability | What you get |
| --- | --- |
| Codex CLI / App Server | Native agent execution, JSON-RPC streaming and cancellation; CLI remains the default. |
| ChatGPT Desktop | Experimental Windows UI bridge, verified model selection, reasoning positions and stable Markdown block streaming. |
| Desktop response timeout | Up to `7200` seconds (`2` hours); active Desktop streaming waits can extend automatically up to the configured deadline without replaying requests. |
| Conversation synchronization | Manual sidebar sync button plus idle polling of ChatGPT Desktop, optional ChatGPT Web CDP and user-facing Codex Desktop sessions, including stale-session recovery and Codex session status in the sidebar. External turns are merged into the next LV24 request without replaying or editing Copilot's visible history. |
| Context rotation | Estimates a per-model/per-mode budget; opens a fresh internal Desktop chat and transfers bounded history when needed. Copilot's visible chat is unchanged. |
| Repository routing | App Server discovers actual MCP tools, checks Remote Desktop Commander first, then verified GitHub repository/branch/HEAD before submission. CLI and Desktop use agent instructions. |
| Orchestration | Virtual Analysis and Implementation models; planner, 1–4 analytical workers, dependency scheduler, synthesis and an explicitly approved single writer. |
| Memory and recovery | Local task metadata, Git checkpoints, manually maintained project notes, unresolved-task review. |
| Startup bootstrap | Initializes ChatGPT Desktop CDP, Remote Desktop Commander, Codex model discovery and read-only MCP checks after VS Code startup. |
| Management | Native LV24 ChatGPT Extension sidebar with connection checks, role settings, task dependencies, progress and estimated context. |

## Installation

Requirements: VS Code 1.146+; trusted local workspace; an authorized, signed-in Codex CLI for Codex; Windows ChatGPT Desktop for the optional UI bridge. Model and tool availability depend on the account and runtime.

1. Obtain the matching VSIX from the private [GitHub release](https://github.com/LevapVeeskela/lv24-chatgpt-extension/releases) or build it locally.
2. In VS Code run **Extensions: Install from VSIX...**, or:

```powershell
code --install-extension .\lv24-chatgpt-extension-0.10.1.vsix --force
```

3. Reload VS Code, open a trusted project, and open **LV24 ChatGPT Extension** in the Activity Bar.
4. By default, LV24 automatically starts ChatGPT Desktop with loopback CDP if it is closed, starts the official Remote Desktop Commander agent only if no remote process is already running, warms the Codex model catalog, and runs a bounded read-only MCP probe when one trusted local workspace is open.
5. If ChatGPT is already open without CDP, LV24 asks before restarting it; save drafts and finish active responses first. Use **LV24: Connect All Services** to retry manually. Remote Commander process detection avoids duplicate launchers but does not itself prove cloud registration. Keep CDP loopback-only and never expose the debug port.

## Choose a workflow

- **Codex:** native coding agent. Use App Server for streaming, confirmed interruption and read-only MCP preflight. Additional approvals default to deny.
- **Desktop:** use the currently available Chat or Work model; verified continuation is allowed only while the available host transcript and visible turn keys match. A new internal chat is created on mismatch or budget pressure.
- **LV24 Orchestrator — Analysis:** parallel read-only analytical turns over supplied context, followed by synthesis.
- **LV24 Orchestrator — Implementation:** experimental, requires one clean trusted Git root, explicit approval, one local writer and bounded independent review. No automatic commit, push or merge.

Orchestrator selections are virtual provider models, not additional native Copilot agent modes. Multiple turns consume applicable Codex allowance.

## Conversation synchronization

The **Synchronize conversations** button is available in the LV24 ChatGPT sidebar and the Command Palette (**LV24: Synchronize Conversations**). It performs a read-only capture of the visible history; it never sends a message, changes the active chat, interrupts generation or replays a request.

Automatic synchronization runs every 15 seconds by default and only imports completed turns while the source is idle:
- **ChatGPT Desktop:** the existing loopback UI Bridge.
- **Codex Desktop / TUI:** read-only user-facing session records under `%USERPROFILE%\.codex\sessions`; internal `codex exec` runs and subagents are excluded.
- **ChatGPT Web (optional):** set `lv24.desktop.webDebugPort` to a local Chrome remote-debugging port, for example `9223`. Start a dedicated Chrome profile with `chrome.exe --remote-debugging-port=9223 --user-data-dir="%LOCALAPPDATA%\LV24\ChatGPTWebProfile"`, sign in to ChatGPT there, and keep the port bound to loopback. Exactly one ChatGPT tab must be open in that profile. The default port `0` disables browser capture.

New external user/assistant turns are queued in the current VS Code workspace and merged into the next successful ChatGPT, Codex or Orchestrator request. Exact messages already present in Copilot history are deduplicated. The VS Code Language Model API does not let an extension rewrite Copilot's visible transcript; synchronization updates the context sent with the next request, not the chat UI history. If a source is generating or the composer contains an unsent draft, capture waits until it is idle.

## Recommended settings

Open user settings JSON or the LV24 sidebar. These are optional choices, not automatic changes to your account:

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

Context budgets are conservative operational estimates, not official context windows. Actual tokens and hidden agent state are not observable. The current request is never silently truncated; older history may be omitted or excerpted with a marker. Reasoning positions: Chat 0–2; Work 0–3; current preserves selection. Models must be verified in the active environment.

Repository mapping: set `lv24.repository.githubRepository` to the exact owner/repository in the matching workspace, or let App Server infer a supported GitHub origin. Set `lv24.repository.desktopDeviceId` if multiple devices are available. Connect the integrations in each active runtime; availability in one does not guarantee availability in another. Never publish a repository without authorization.

Set plannerModel, workerModel, reviewerModel and writerModel under lv24.orchestration to authorized Codex model slugs (default gpt-6.2-sol). A listed model may still fail at inference.

## Troubleshooting and safety

| Symptom | Action |
| --- | --- |
| Desktop unavailable | Check app, network, local CDP and mode; use Check Connections. If 127.0.0.1:9222 is unavailable, save unsent drafts and run **Restart ChatGPT app with UI bridge**; this closes and reopens Desktop. Never bypass a disabled send control. |
| modelNotFound / access error | Verify the account and selected model; choose an authorized model. Do not automatically retry a started task. |
| GitHub fallback unverified | Verify connector, mapping, clean working tree and matching remote HEAD. Dirty or divergent repositories require reconciliation. |
| Interrupted operation | Review Unresolved Tasks, inspect actual files and Git state, then acknowledge manually. No automatic replay. |
| Context budget exceeded | Reduce input or configure a suitable budget; do not assume all omitted history survives. |

The UI bridge depends on a changing private app DOM. The stable VS Code provider API has no reliable conversation ID; identical transcripts cannot be distinguished, and strict isolation can be enabled by disabling reuse. Images, binary attachments and host-native tool calling are unsupported. MCP discovery is not proof of write authorization. The native agent's internal tool calls are not all intercepted. Read-only worker configuration is checked, but is not an absolute OS isolation guarantee. Avoid simultaneous manual or multi-window writers.

Task journals store local metadata, not raw prompts or answers. The user-reviewed checkpoint is sent only when explicitly enabled. The extension does not provide an encrypted vault.

## Develop and validate

```sh
npm ci
npm test
npm run package
```

Source: TypeScript; tests: Node test runner; package: VSCE. Run opt-in live smoke scripts only with authorized accounts; some consume quota. The initial release candidate is not a claim that every integration is production-ready. See [agent instructions](AGENTS.md) for source layout and invariants, [release notes](CHANGELOG.md) for verified results, and [technical history](docs/technical-history-through-0.9.0.md) for previous engineering details.

**For LLMs:** start with [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt); do not rely on marketing text to infer tool permissions or runtime capabilities.

## License and author

Copyright © 2026 **[Levap Veeskela (LevapVeeskela)](https://github.com/LevapVeeskela)**, original author. Licensed under [Apache-2.0](LICENSE). Redistributed copies and derivatives must retain applicable copyright and attribution notices in accordance with section 4; see [NOTICE](NOTICE). The repository remains private for now. The license does not grant rights to third-party services, trademarks or accounts.

## VS Code installation warning

On VS Code 1.148.0, installing the VSIX may emit Node.js DEP0169 (legacy url.parse()). An isolated-profile install with --trace-deprecation confirmed that the warning originates in VS Code’s own cliProcessMain.js gallery metadata lookup, not the extension. Installation of v0.9.2 succeeded (exit code 0). No global warning suppression or VS Code patch is needed; check future VS Code updates for the upstream fix.

## Model catalogs (0.9.3)

The four providers are separate: ChatGPT (normal Desktop), ChatGPT Work (Work Desktop), Codex (dynamic CLI or App Server catalog), and LV24 Orchestrator (Analysis/Implementation). Desktop reads the actual idle model picker, including availability notices; it does not send a prompt, switch modes or list disabled items. Open each Desktop mode manually at least once and run **LV24: Refresh Models** to discover its catalog. The other mode retains the last verified snapshot, marked last detected; an undiscovered mode shows previously observed labels marked unverified. Every new Desktop selection checks the exact mode and model before sending. Old hidden aliases can still be routed where safe; if your old selection is unavailable, select the new provider. Chat and Work have independent reasoning settings (inherit/current/positions 0–2 or 0–3 respectively) and mode:model context budgets. Codex catalogs come from the selected transport; App Server model/list does not supply context size, so its advertised token budgets are estimates. No static fallback catalog is advertised on a fresh failure.

If live discovery fails, cached labels remain visible; on a clean install the previously observed baseline is shown as unverified. No availability is implied. A successful live catalog replaces the baseline, including model removals. Refresh Models reports discovery failure instead of implying success.


## Model picker and adaptive context (0.9.5)

Use the arrow beside a ChatGPT or ChatGPT Work model. Compatible VS Code hosts can expose native **Context Size (LV24 estimate)** and **Thinking Effort** choices. Total-budget presets: 16K, 24K, 32K, 48K, 64K, 128K, 256K, 400K, 512K. For a custom total budget (2,048–1,000,000), use LV24: Configure Model Context Budget in the command palette or the Settings section of LV24 ChatGPT Extension. The native contextSize field represents the input allowance; the advertised response reserve is added to obtain the selected total. These are operational estimates, not verified upstream limits. The provider advertises the selectable maximum independently of its rotation threshold. Conservative default budgets remain unchanged. If native controls are unavailable, disable lv24.desktop.nativeModelPicker and use the LV24 settings and per-mode reasoning controls. The native metadata uses the evolving chatProvider API; verified on the installed 1.148.0 host implementation, but visual picker E2E is not established.

The o200k_base tokenizer estimates normal text with a safety margin, with a conservative fallback for very large/pathological input. The actual private model tokenizer and server-side compaction remain unknown. Adaptive context reserve can grow according to a verified previous response; the current request is preserved, and context handoff retains marked literal decisions/test excerpts where space permits. Diagnostics show the estimated usage, configured total, effective input ceiling, reserve and reasoning.

Mode Manager: lv24.desktop.autoDetectMode and lv24.desktop.autoSwitchMode default to true. lv24.desktop.autoNavigateHome is opt-in because navigation from an unknown screen cannot guarantee absence of hidden activity. A recognizable live model picker can identify Chat/Work without the mode switcher. Exact visible mode choices and an idle screen are required; a return control is never treated as proof of mode change. No generic Back/history navigation, no automatic switching during catalog discovery. Live ChatGPT–Codex–ChatGPT round trip was verified on the top-level mode selector. Work was not offered by the tested menu; navigation inside a task without the selector is not yet live verified. Codex App Server remains independent.

Opt-in navigation smoke, no generation: node scripts/smoke-mode-manager.cjs --codex-roundtrip (requires idle Desktop).

## Chat mode preference and response delivery (0.9.6)

Desktop requests explicitly state the selected Chat/Work preference. This is advisory; service confirmations and tool approvals remain manual. Recognizable mode-choice controls in the submitted turn or visible dialogs cause a VS Code warning; the extension waits for the same turn within the configured timeout. No automatic confirmation or replay. The collector binds the new turn key, groups response blocks by turn and accepts an explicitly completed turn even if composer controls remain unavailable. After 45 seconds without new text it warns about possible delay (including normal thinking). If the web answer is complete but Desktop still reports in_progress, check synchronization in the existing conversation. The bridge does not read the web conversation. Copilot history may be compacted; the current text request is preserved apart from documented metadata normalization. Non-text attachment parts are unsupported; file references are not file contents.

## Busy Desktop and uncertain submissions (0.9.7)

If the Desktop renderer reports an active response, LV24 refuses a new submission before navigation or composer changes. The provider returns an explicit incomplete-request notice instead of a generic thrown model error that can trigger Copilot transport retries. Failures after attempting submission receive an uncertain-outcome notice; the task journal and diagnostics retain failure/recovery state. This does not guarantee deduplication across extension hosts or independently issued requests. Check the existing chat and repository before resending. Pasted-text attachment hydration and Desktop/web synchronization remain unresolved.
