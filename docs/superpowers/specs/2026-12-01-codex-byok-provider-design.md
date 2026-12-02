# Codex BYOK provider for VS Code Chat — design

- Date: 2026-12-01
- Status: draft, awaiting owner approval
- Project: `lv24-chatgpt-extension`
- Scope: variant 2 (Copilot Chat + ChatGPT/Codex models + Desktop Commander MCP)

## Intent

Use the ChatGPT account that is already signed in to Codex as a model provider in
VS Code Chat (BYOK), with native tool calling. The Copilot harness keeps the agent
loop and executes MCP tools; Desktop Commander provides computer/terminal/file
tools, the GitHub MCP/plugin provides code-host tools.

This is **not** the free ChatGPT web chat. It uses the Codex endpoint
(`https://chatgpt.com/backend-api/codex`) and therefore the Codex quota of the
signed-in ChatGPT plan. Free web models (`GPT-6.2`, `GPT-6`, `GPT-5.6 Sol` in the
web picker) have no public API and are out of scope.

## Goals

- Register a `LanguageModelChatProvider` so Codex models appear in the VS Code
  Chat model picker.
- Stream text and emit native tool calls; accept tool results on the next turn.
- Discover the account's available models dynamically.
- Reuse the existing Codex OAuth session from `~/.codex/auth.json`, refresh it
  when needed, and never log or persist tokens in the extension.
- Work with Desktop Commander MCP and the GitHub MCP without implementing an MCP
  client inside the provider.
- Fail with actionable errors for 401/403/429, missing Codex login and model
  changes.

## Non-goals

- Free ChatGPT web models or any browser/session scraping bridge.
- Publishing to the VS Code Marketplace.
- Replacing Copilot, implementing a chat UI, or running the agent loop.
- Bundling Desktop Commander or GitHub MCP; they stay separate MCP servers.

## Evidence collected

- Codex CLI 0.172.0, `codex login status` → `Logged in using ChatGPT`;
  `auth_mode=chatgpt`, tokens present.
- `POST https://chatgpt.com/backend-api/codex/responses` with OAuth headers
  returned 200 and a native `function_call` (`get_time`).
- A second request with `function_call_output` returned the final assistant text.
- `GET https://chatgpt.com/backend-api/codex/models?client_version=...` returned
  the account catalog (12 models, 10 visible in the app-server).
- Codex Desktop is an Electron app (`app.asar` 403 MB). Its UI talks to
  `codex app-server`; the native app-server owns auth and backend requests. The
  UI exposes no model API. The webview also contains a
  `codex_vscode_copilot` provider, which is the GitHub Copilot Pro+ integration,
  not a free ChatGPT path.
- The open-source Codex repo defines
  `CHATGPT_CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex"` and the
  Responses API client used by the app-server.

## Approaches considered

1. **Direct Codex backend provider (chosen).** Read the existing OAuth session,
   call `/backend-api/codex/responses` and `/models`, map messages and tools.
   Native tool calling, streaming, dynamic model list.
2. **App-server as the model.** Rejected: the app-server is an agent runtime with
   its own system prompt and tools; it cannot accept Copilot's tool schemas and
   return tool calls for Copilot to execute.
3. **OpenAI API key.** Supported fallback, but billed per token and not the
   ChatGPT subscription. VS Code already supports a custom/OpenAI provider.
4. **Web ChatGPT bridge.** Rejected: no API, ToS/ban risk, prompt-simulated tool
   calling, fragile anti-bot flow.

## Architecture

```
Copilot Chat (harness)
  └─ LanguageModelChatProvider (this extension)
       ├─ CodexAuth        ~/.codex/auth.json, OAuth refresh
       ├─ CodexModelCatalog GET /backend-api/codex/models
       ├─ CodexResponses   POST /backend-api/codex/responses (SSE)
       └─ MessageMapper    VS Code messages/tools ↔ Responses items
  └─ MCP servers (copilot harness): desktop-commander, github
```

The provider never runs MCP tools. It only forwards the tool definitions it
receives from VS Code and returns `function_call` items as
`LanguageModelToolCallPart`s. Copilot executes the MCP tool and sends the result
back as a tool result message.

## Components

| File | Responsibility |
|---|---|
| `src/extension.ts` | activation, provider registration, commands |
| `src/codex/auth.ts` | read `auth.json`, validate, refresh OAuth, redact errors |
| `src/codex/models.ts` | fetch/cache model catalog, map to `LanguageModelChatInformation` |
| `src/codex/responses.ts` | HTTP/SSE client, headers, cancellation, retries |
| `src/codex/mapper.ts` | messages/tools/tool results ↔ Responses API items |
| `src/codex/provider.ts` | `LanguageModelChatProvider` implementation |
| `src/config.ts` | base URL, timeouts, model cache TTL, feature flags |
| `src/log.ts` | redacted output channel |
| `package.json` | `contributes.languageModelChatProviders`, commands, configuration |

## Auth flow

1. Read `%USERPROFILE%\.codex\auth.json`.
2. Require `auth_mode=chatgpt` and `tokens.access_token`/`account_id`.
3. On 401, refresh with the refresh token at the Codex OAuth token endpoint and
   use the new token in memory. Do not print tokens; do not commit or log the
   file.
4. If refresh fails, show: "Sign in to Codex (CLI or extension), then reload".

## Request shape

Headers: `Authorization: Bearer <token>`, `chatgpt-account-id: <account_id>`,
`originator: codex_cli_rs`, `User-Agent: codex_cli_rs/<version>`,
`OpenAI-Beta: responses=experimental`, `Content-Type: application/json`,
`Accept: text/event-stream`.

Body: `model`, `instructions`, `input`, `tools`, `tool_choice`,
`parallel_tool_calls`, `stream: true`, `store: false`,
`include: ["reasoning.encrypted_content"]`.

## Response mapping

- `response.output_text.delta` → `LanguageModelTextPart`.
- `response.output_item.added` with `item.type=function_call` →
  `LanguageModelToolCallPart` (name, call_id, arguments).
- `response.completed` → finish; capture usage for token count when available.
- `response.failed`/`error` → typed error with status and a short body.
- Cancellation: abort the HTTP request on `CancellationToken`.

## Model catalog

- Primary: `GET /backend-api/codex/models?client_version=<codex version>`.
- Fallback: cached catalog from `codex debug models` or a static list of the
  account's visible models.
- Map `slug` → `id`, `display_name` → `name`, `visibility=list` → visible,
  `supported_in_api` → available; set `capabilities.toolCalling=true` and
  `imageInput` from `input_modalities`.

## Error handling

| Condition | Behavior |
|---|---|
| No `auth.json` / not ChatGPT | actionable notification, provider returns no models |
| 401 | refresh once, retry once; then ask to sign in |
| 403 | show backend message, suggest VPN if Cloudflare block |
| 429 | show quota/rate-limit message, no automatic retry loop |
| Model missing | refresh catalog once, then show available models |
| Network/cancel | stop stream, preserve partial text |

## Security

- Tokens and `auth.json` values never appear in logs, errors, telemetry or the
  webview.
- Redact `Authorization`, `chatgpt-account-id`, cookies and token-like strings.
- No telemetry; no external calls except the Codex backend.
- The extension is local-only; not published to the Marketplace.

## Testing

- Unit: mapper (text, tool call, tool result, images), SSE parser, error mapping,
  redaction.
- Integration (manual/CLI probes): model list, simple text, tool call, tool result
  loop, cancellation, 401 refresh.
- VS Code smoke: Extension Development Host, select a Codex model, ask
  `desktop-commander/list_directory` on a temp folder, verify the tool call and
  final answer; repeat with GitHub MCP.
- Regression: no token in logs; reload after Codex login; model picker refresh.

## Risks

- **Unofficial use of the Codex backend.** OpenAI may change or restrict it;
  the extension must not be published. The official path remains the Codex
  harness or an API key.
- **Quota:** uses the plan's Codex allowance, not free web ChatGPT. The UI must
  say this.
- **Token refresh:** client ID/endpoint can change; fail closed with a clear
  sign-in message.
- **Model names:** catalog is account-specific; never hardcode only one model.
- **Tool-call fidelity:** native Responses API, but long agent loops can still
  hit context/rate limits.

## Open questions for owner

1. Extension display name and vendor ID (e.g. `lv24-codex-chatgpt`)?
2. Auto-configure Desktop Commander MCP from the extension, or keep MCP setup
   manual?
3. Accept that variant 2 consumes Codex/subscription quota (not free web)?
4. Local VSIX only (no Marketplace) — confirm.
