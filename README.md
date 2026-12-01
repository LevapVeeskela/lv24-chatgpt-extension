# ChatGPT (Codex) for Copilot

Local VS Code extension that exposes the ChatGPT/Codex models of the signed-in
Codex account as a BYOK provider in VS Code Chat.

- Reads the existing Codex OAuth session from `~/.codex/auth.json`.
- Uses the Codex backend (`https://chatgpt.com/backend-api/codex`).
- Streams text and native tool calls.
- Desktop Commander and GitHub remain separate MCP servers; the Copilot harness
  executes their tools.

## Requirements

- VS Code 1.146 or newer.
- Codex signed in with a ChatGPT account (`codex login`).
- A ChatGPT plan with Codex access.

## Usage

1. Install the VSIX.
2. Open the Chat model picker and select a model under **ChatGPT (Codex)**.
3. If models are missing, run `ChatGPT (Codex): Sign in to Codex`, then
   `ChatGPT (Codex): Refresh Models`.

## Notes

This is a local, unofficial provider. It uses the same backend as the Codex
client and therefore consumes the plan's Codex allowance. It is not the free
ChatGPT web chat and must not be published to the Marketplace.
