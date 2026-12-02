> Historical snapshot: licensing and publication restrictions below describe the project before v0.9.2. Current license: Apache-2.0; see root LICENSE and NOTICE.

# ChatGPT (Codex) for Copilot

Private, unofficial VS Code extension exposing two distinct agent transports in
VS Code Chat. Neither transport is a general-purpose model-only API.

## Requirements

- VS Code 1.146 or later, Node-compatible extension host.
- Codex CLI and an existing Codex login for the native transport.
- ChatGPT desktop app on Windows for the experimental desktop bridge.
- A trusted workspace for sending project context.

## Providers

- **ChatGPT (Codex):** runs the native Codex agent via the CLI or experimental App Server. Codex owns its
  agent loop and MCP configuration. Usage consumes applicable Codex allowance.
- **ChatGPT (UI bridge):** experimental desktop UI integration. The app owns
  its conversation and available tools. The bridge relies on UI selectors
  and may break after an application update. Do not publish this extension.

The VS Code host's native tool-calling and binary/image attachments are not
supported by these transports. Local file links and supplied text context are
preserved. Title requests are handled locally.

## Conversation isolation

The current stable provider interface does not expose a reliable conversation
identifier. Version 0.7.0 keeps Codex requests isolated. Desktop can reuse only the currently visible verified chat or open a new one with a bounded host transcript. It deliberately
does not infer session identity from a first message, and it never retries
agent actions automatically after failure. This trades extra context tokens
and new desktop conversations for isolation. Native agent state not present
in the transcript cannot be recovered.

The shared gateway queues up to eight waiting requests per resource in FIFO
order, cancels queued work and serializes both UI aliases against a single
desktop resource (and Codex requests per workspace folder). The session registry
supports explicit host IDs but remains stateless with the current provider API.
The UI bridge requires
an expected local CDP page and an empty new chat, and does not read or overwrite
the clipboard. It is not a security boundary against other local processes:
CDP is privileged, and multiple VS Code windows or manual app interaction are
not fully isolated. Do not expose the debugging endpoint over the network.

## Development

    npm ci
    npm test
    npm run package

Tests compile the TypeScript project and exercise transcript mapping, title
handling, CDP target validation/lifecycle, FIFO scheduling, session isolation,
gateway routing and CLI completion/cancellation using test doubles.
Codex requests require one trusted local workspace folder.

## App Server transport (experimental)

The installed Codex executable supports the stdio App Server protocol. Run the
read-only discovery probe (requires an absolute executable path):

    node scripts/probe-app-server.cjs "C:\path\to\codex.exe"

The probe performs initialize, initialized and model/list, then closes the
process without starting a turn or granting approvals. On Codex CLI
0.171.0-alpha.13.2 (Windows) it returned 11 visible models. The default transport remains CLI. Select App Server in user settings:

    "lv24.codex.transport": "app-server",
    "lv24.codex.approvalMode": "deny"

App Server streams agent-message deltas over stdio, verifies the selected model,
working directory and sandbox, interrupts the active turn on cancellation, and
does not retry failed actions. It uses one ephemeral thread per request.
Tool execution belongs to the native agent; only lifecycle events are logged.
The optional application-level approval mode "ask" requests explicit one-time
confirmation for ordinary, fully described commands. File, network and
persistent privilege grants are never automatically accepted. Unsupported
interactive requests terminate the turn. Existing native MCP configuration is
still relevant; a sandbox does not guarantee isolation of external MCP tools.

The live smoke script makes a single read-only generation and consumes
Codex allowance:

    node scripts/smoke-app-server.cjs "C:\path\to\codex.exe" <model>

Live validation on Windows with Codex CLI 0.171.0-alpha.13.2, after network
access was restored: gpt-6.2-sol returned the exact smoke response in five
streamed fragments. The cancellation smoke received a server-confirmed
interrupted status after one fragment. Run it with:

    node scripts/smoke-app-server-cancel.cjs "C:\path\to\codex.exe" gpt-6.2-sol

A catalog entry does not guarantee inference access: gpt-5.5 returned
modelNotFound in the same environment. Select an authorized available model.
The network root cause of the earlier generic failure was not independently
diagnosed. The CLI remains the default and no automatic retry is performed.

App Server is experimental; do not enable it for unattended critical operations.
Switch back to CLI explicitly if incompatible. No automatic fallback occurs.

## Desktop Bridge settings (experimental)

The Windows Work-mode picker was inspected directly and exposes ten
named models (Astra, Sol, Terra and Luna variants). The historical GPT-6.2 and
GPT-6 provider IDs are retained as Sol aliases in Work and exact GPT-6.2/GPT-6 in normal Chat. A model must
match exactly and its selection must be verified before submission.
The catalog is a snapshot of the inspected UI, not a live availability promise.

    "lv24.desktop.reasoningLevel": "2",
    "lv24.desktop.stream": true,
    "lv24.desktop.timeoutSeconds": 300

Reasoning levels are the actual slider positions (Chat 0–2; Work 0–3); "current" leaves
the position unchanged. The app determines their semantics. The bridge
streams stable Markdown blocks, holding the mutable last block until
completion, and rejects conflicting rewrites rather than duplicating text.
Set stream to false to receive the final response only.

Use "ChatGPT (UI bridge): Check Desktop Bridge Connection" or:

    node scripts/probe-desktop.cjs

The diagnostic does not print chat text or project names. A live smoke test is:

    node scripts/smoke-desktop.cjs "GPT-6.2 Sol"

It creates a new chat and uses one generation if the send button is enabled.
During v0.5.0 validation, the CDP endpoint, picker and reasoning selection
worked in ChatGPT Work, but the send button remained disabled after inserting
the verified prompt. No request was submitted and the exact test draft was
cleared. Select an appropriate project if the app requires one and verify
that sending works manually before repeating the test. In v0.5.1 normal\nChat mode passed a live generation and a three-turn continuation/rotation\nsmoke test with a deliberately lowered context budget.

The bridge does not switch app modes, select projects or bypass a disabled
send control. It refuses to overwrite existing drafts. Cancellation stops the
desktop response only if the submitted user message can be identified;
otherwise it cancels locally. Manual interaction and multiple extension
hosts remain outside the bridge's isolation guarantees.

## Context rotation and repository fallback

Desktop estimates input and output tokens using UTF-8 byte length / 2 plus
fixed overhead, not an official tokenizer or actual server context usage.
Initial operational budgets: GPT-6.2 48000, GPT-6/6.1 32000, GPT-5.6 24000.
The rotation ceiling is budget × threshold minus a response reserve (up to
8192 estimated tokens). Configure per model suffix or mode:model:

    "lv24.desktop.reuseVerifiedChat": true,
    "lv24.desktop.rotationThreshold": 0.75,
    "lv24.desktop.contextBudgets": {
      "chat:gpt-6.2": 48000,
      "work:gpt-6.2-astra": 64000
    }

The manager compares the complete available host transcript prefix, workspace,
model, mode, reasoning configuration, last assistant response and visible DOM
turn keys. A mismatch, lost state, host history truncation or exceeded budget
opens a fresh Desktop chat before submission. Only the latest user request
is sent on a verified continuation. A fresh chat receives recent history and
the first task if it fits; older entries may be omitted or represented by
literal, marked excerpts with an explicit omission count.
Version 0.6.0 groups adjacent user and assistant exchanges when packing
history and uses Unicode-safe literal excerpts. The current request is never truncated. No synthetic summaries are presented
as facts. Copilot's visible transcript is not reset. The stable VS Code API
does not expose a conversation ID; indistinguishable identical transcripts
remain a limitation. Disable reuse for strict isolation. Native tool state
and unseen chat context cannot be reconstructed; rotation is not a guarantee
against model degradation or server-side context compaction.

Repository fallback policy is passed to both native agent transports:

    "lv24.repository.fallbackEnabled": true,
    "lv24.repository.githubRepository": "owner/repo"

Set the repository mapping only for the matching trusted workspace.
The agent should check Desktop Commander first, then use an authorized
GitHub connector for the exact repository and branch if local access is
unavailable before any writes. If either connection or mapping is missing,
ask the user to connect the appropriate integration and publish the repository
if necessary. No automatic publishing, credential access, or replay after
uncertain writes is allowed. GitHub may only provide read access in ChatGPT;
use an authorized write-capable Codex workflow for edits. For CLI and Desktop UI this remains an agent instruction. Plugins must be
available and authorized in each active runtime.

## Agent Platform: App Server repository preflight (0.6.0)

The App Server transport now discovers its actual MCP catalog in the same
thread before submitting the task. It handles pagination, authentication and
connection states, validates required tool arguments, and refuses ambiguous
tool registrations. It does not log raw tool payloads or authentication data.

    "lv24.codex.transport": "app-server",
    "lv24.repository.fallbackEnabled": true,
    "lv24.repository.preflightEnabled": true,
    "lv24.repository.githubRepository": "owner/repo",
    "lv24.repository.desktopDeviceId": ""

The repository mapping can be left empty to infer a supported github.com
origin. An explicit mapping must not conflict with the local origin.
If multiple computers are connected, configure the intended device ID.
Preflight uses only read-only MCP operations:

1. Inspect the local Git root, current branch, HEAD and dirty status.
2. Discover the native MCP catalog, including tools aggregated in codex_apps.
3. Prefer Remote Desktop Commander; verify the expected loose Git HEAD and
   branch ref on the same device.
4. Otherwise check the exact mapped GitHub repository and branch HEAD. Reject
   GitHub fallback when local changes are uncommitted or remote HEAD differs.
5. If verification is inconclusive, report an unverified route and instruct
   the agent to ask for any missing repository access before remote changes.

Packed refs and linked worktrees may prevent the Desktop identity probe; no
identity is fabricated. Matching Git refs do not prove equality of dirty
working trees. GitHub repository/branch verification does not establish write
permission. The router selects and describes a verified route, but does not
intercept or enforce every tool invocation made by the native agent. The
Failover Manager disallows preflight switching after submission, and the
extension never resubmits an already-started task. It does not automate
publishing, installation, merging or approval of MCP write operations.
CLI and Desktop UI still use agent instructions rather than direct preflight.
Disable preflight if the extra connection checks are undesirable.

Live diagnostics (use an absolute path to the installed Codex executable):

    node scripts/probe-mcp-inventory.cjs "C:\path\to\codex.exe"
    node scripts/smoke-repository-router.cjs "C:\path\to\codex.exe"
    node scripts/smoke-app-server-routing.cjs "C:\path\to\codex.exe"

The first two perform discovery and read-only checks without a generation
turn; the third consumes one short generation. On the tested Windows
installation, the live router verified the Remote Desktop Commander branch
and commit, and a read-only generation through the same App Server thread
succeeded. GitHub tools were discovered; live GitHub failover for this project
was subsequently validated using the private project repository and a diagnostic\nGitHub-only route. This proves read access and matching HEAD, not an actual write\nfailover. The real connector returns repository_full_name and branch names;\nfetch_commit resolves the verified branch to its HEAD SHA.

## Persistent task journal and project checkpoint (0.7.0)

The shared gateway records metadata in VS Code workspaceState before dispatch
and stores a transport outcome and available Git branch/HEAD/dirty checkpoint
after dispatch. This applies to both Codex and Desktop. A crash leaves a
running record; failure or cancellation leaves an uncertain record. Neither
is automatically replayed. A completed transport response is not evidence
that every requested change or test succeeded.

    "lv24.memory.journalEnabled": true,
    "lv24.memory.includeCheckpoint": false

Commands (Command Palette):
- LV24: Review Task Journal — inspect recorded outcomes and Git checkpoints.
- LV24: Review Unresolved Tasks — inspect uncertain or interrupted operations;
  acknowledge only after manually reconciling repository and tool state.
- LV24: Edit Project Checkpoint — maintain a user-reviewed note (up to 4000
  characters) containing architecture decisions, verified test results, changed
  files, remaining tasks or other relevant project context.
- LV24: Clear Workspace Memory — explicitly delete this workspace's records
  and checkpoint.

The journal does not retain raw prompts, responses, credentials, diffs or
tool output. It retains the latest 50 completed records plus unresolved
records, which are never pruned automatically. Metadata and notes are local
workspace storage, not an encrypted vault, not synced by this extension,
and not committed to Git. Do not store secrets in checkpoint notes. When
includeCheckpoint is explicitly enabled, the reviewed note is sent as
historical context to the selected model and counted in Desktop's context
budget. Changing the note invalidates the Desktop reuse scope. The current
request remains intact.

Recovery is manual: verify the current repository, tool side effects and
test results, then continue with a new user request. The journal does not
capture hidden native agent state or automatically synthesize semantic
memory, changed-file lists or test results. VS Code workspaceState persistence
and multi-window coordination are host-dependent; an apparently interrupted
record may still be active in another window. Do not acknowledge it until
reconciled. Unit tests simulate persisted storage and gateway lifecycle;
a full VS Code restart/extension-host E2E test is not yet performed.

## Known limitations

- Desktop responses use best-effort Markdown reconstruction and block-level
  streaming, not raw token streaming. Live response completion/streaming is
  subject to live UI compatibility; rich interactive widgets are unsupported.
- Cancellation and model selection depend on the desktop UI and require live
  smoke testing. The native CLI may spawn subprocesses whose lifecycle depends
  on the operating system.
- Model aliases and context limits remain provisional. No direct private
  backend authentication or token handling is implemented.
- A historical design document in docs/ describes an earlier architecture,
  not the current implementation.


## Agent Orchestration (0.8.0)

Select **LV24 Orchestrator — Analysis** or **LV24 Orchestrator — Implementation** in the ChatGPT (Codex) model picker. These are virtual provider models, not native Copilot agent modes. Both use App Server independently of the ordinary transport setting.

    "lv24.orchestration.plannerModel": "gpt-6.2-sol",
    "lv24.orchestration.workerModel": "gpt-6.2-sol",
    "lv24.orchestration.reviewerModel": "gpt-6.2-sol",
    "lv24.orchestration.writerModel": "gpt-6.2-sol",
    "lv24.orchestration.concurrency": 2

Model slugs must be available to the account. Each orchestration consumes multiple Codex turns. The planner returns a bounded JSON DAG (1–4 subtasks). The scheduler rejects cycles, unknown dependencies, duplicate IDs and write roles. Independent analysts run concurrently; dependent tasks wait for successful results. Failure cancels siblings and waits for cleanup. There is no automatic retry or model fallback.

Analysts receive the supplied Copilot transcript and optional checkpoint, not an automatic repository crawl. Per-thread config disables Apps, plugins, hooks, browser/computer tools, nested agents, shell, web search and known Desktop Commander/node_repl MCP servers. The server must confirm read-only sandbox and approvalPolicy=never, and the complete MCP inventory must show all listed servers disabled without tools. Unknown active servers cause a fail-closed error. This checks reported configuration, not an exhaustive OS security boundary. Global user config is unchanged.

Implementation requires a trusted clean local Git repository opened at its root. Branch and HEAD are checked before planning and again after explicit confirmation. One restricted workspace-write agent may inspect and edit files and run local tests; MCP and external tools are disabled and no escalation is granted. The extension checks branch/HEAD and Git diff --check, and sends a bounded tracked diff and writer report to an independent reviewer. Untracked file contents are not reviewed; the reviewer does not independently execute tests. Changes remain for manual review; the host does not automatically commit, merge or push. Unexpected HEAD/branch changes require reconciliation, not automatic rollback. Keep other writers idle. Requests use the task journal.

Opt-in diagnostics (generation tests consume Codex allowance):

    node scripts/probe-isolated-worker.cjs "C:\path\to\codex.exe"
    node scripts/smoke-orchestrator.cjs "C:\path\to\codex.exe"
    node scripts/smoke-isolated-writer.cjs "C:\path\to\codex.exe"

Live analysis smoke on Windows with gpt-6.2-sol verified two parallel workers and synthesis. The writer smoke targets a disposable temporary directory and verifies a marker file. Full VS Code UI confirmation and automatic integration of separate worktrees are not covered; multi-writer execution is not implemented.


## Management UI (0.9.0)

Open **LV24 ChatGPT Extension** in the VS Code Activity Bar. The native tree view contains Connections, Settings, Requests and Recovery. Connection checks are explicit, cancellable and do not generate a model response. They check the local Desktop CDP endpoint, App Server handshake and read-only repository routing via the same MCP protocol used by the provider. The timestamp indicates the last completed check; discovery is not proof of continuous availability or write permission. Unknown/failed checks do not imply an integration is uninstalled.

The settings rows open native pickers for transport, model roles, parallelism, reasoning and rotation threshold. All settings remain available in the extension settings page. Request diagnostics show queue and execution state, elapsed time, orchestration stages and dependency IDs, and estimated Desktop context use, budget, response reserve and omitted history count. These estimates do not measure server-side token usage. The graph is a hierarchical dependency list, not a graph editor. Up to 30 terminal runs plus active runs are retained in memory for this extension host only. No raw prompts, responses, diff contents, tool payloads or credentials are collected by this view. The separate persistent workspace journal remains available under Recovery. No automatic generation, retries, commits, merges or installation is triggered by opening the view.

The read-only live connection smoke can be run from the repository root:

    node scripts/smoke-management.cjs

On the tested Windows host the probe confirmed the Desktop CDP endpoint, Codex handshake, both MCP integrations in the catalog and the local repository branch/HEAD through Remote Desktop Commander. The management view and settings actions are covered by mocked VS Code API tests; visual verification in a running extension host is not yet performed.
