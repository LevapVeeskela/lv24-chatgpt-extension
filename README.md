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
identifier. Version 0.4.1 starts a new underlying request for each real user
turn and supplies the available text transcript as context. It deliberately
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

## Known limitations

- Desktop responses are collected after generation, with best-effort Markdown
  reconstruction; rich interactive widgets and full streaming are unsupported.
- Cancellation and model selection depend on the desktop UI and require live
  smoke testing. The native CLI may spawn subprocesses whose lifecycle depends
  on the operating system.
- Model aliases and context limits remain provisional. No direct private
  backend authentication or token handling is implemented.
- A historical design document in docs/ describes an earlier architecture,
  not the current implementation.
