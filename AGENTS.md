# Agent operating guide — LV24 ChatGPT Extension

[English](AGENTS.md) · [Русский](AGENTS.ru.md) · [简体中文](AGENTS.zh-CN.md)

## Start here

Read package.json, this guide and the relevant source/tests before editing. README.md is the human overview; llms.txt is the discovery index; docs/technical-history-through-0.9.0.md is historical, not current authority. The manifest and implementation are authoritative. This project is licensed under Apache-2.0; preserve applicable copyright and attribution notices. Original author: Levap Veeskela (LevapVeeskela). The repository is currently private; agents must not change visibility or publish on behalf of the owner without authorization.

## Architecture map

| Area | Sources |
| --- | --- |
| Activation and providers | src/extension.ts, src/codex/provider.ts, src/ui/provider.ts |
| Shared request lifecycle | src/core/gateway.ts, request-coordinator.ts, session-manager.ts, src/message.ts |
| Native Codex transport | src/codex/cli.ts, app-server.ts, rpc.ts |
| Desktop transport | src/ui/app.ts, cdp.ts, response.ts, prompt.ts; src/core/desktop-route.ts |
| Context rotation | src/core/desktop-context.ts, context-compactor.ts, token-budget.ts |
| MCP / Git identity | src/core/mcp-capabilities.ts, repository-state.ts, repository-router.ts, repository-routing.ts, failover-manager.ts |
| Orchestration | src/core/orchestration.ts, orchestrator.ts, orchestrator-route.ts, worker-isolation.ts |
| Memory and diagnostics | src/core/task-journal.ts, workspace-memory.ts, diagnostics-state.ts, connection-probe.ts, management-view.ts |

Paths in the same table cell without a directory prefix are relative to the preceding directory. Tests live in tests/*.test.cjs; scripts/ contains opt-in live checks.

## Invariants and boundaries

- Keep existing vendor IDs, model IDs and configuration keys compatible. Never infer a stable Copilot conversation ID from the first message.
- Keep resource queue leases until cleanup finishes. Do not retry submitted turns or uncertain tool actions. Cancel and reconcile before switching access routes.
- Desktop: require exact verified model and reasoning selection, trusted local CDP, empty composer and verified chat state. Preserve current request and paths; rotation uses approximate budgets and marked bounded history, never invisible truncation of the current request.
- Repository: verify local root, branch, HEAD, dirty state and remote identity. Prefer authorized Desktop Commander; GitHub fallback requires exact repo and matching clean HEAD. Do not equate discovery with authorization. Do not publish, force-push, merge or install connectors without user authorization.
- App Server preflight is deterministic but does not intercept every native tool call. CLI/Desktop fallback is advisory. Never claim complete tool isolation.
- Orchestration: validate DAG, cap workers, stop siblings on failure, await cleanup. Analysts use read-only/never approval and verified disabled MCP inventory. Writer requires explicit consent and clean local root; no host automatic commit or push. Untracked files are not fully reviewed.
- Keep journal metadata local; no raw prompts, responses, credentials, tool payloads, or diff content in diagnostics. User-maintained notes are opt-in for model context.
- No authentication scraping, quota bypass, disabled-control bypass, exposure of CDP, or claim of official integration.

## Development and release

1. Inspect Git status and current HEAD; preserve existing user changes. Confirm repository mapping and intended branch. Do not treat unknown remote writes as failed.
2. Write regression tests for behavior and error paths. Run npm test, npm run package, git diff --check. npm ci is the clean dependency path; do not silently change the lockfile.
3. Live smoke tests require authorization and may consume account allowance. Distinguish mocked tests, protocol probes and actual UI E2E. Never claim unobserved success.
4. Keep README.md, README.ru.md, README.zh-CN.md, localized package.nls files, CHANGELOG.md and these agent guides aligned. Update package.json and lockfile version together. Validate included assets.
5. Release only to authorized private repository; do not label experimental Writer, multi-window behavior or unverified UI as stable. Verify local and remote HEAD and asset hashes. Report commit, tag, tests and unresolved blockers.

## Acceptance criteria

No regression in existing transports, cancellation and isolated contexts. New behavior is tested, documentation matches actual capabilities, no secrets or generated staging files committed, and all authorized changes are committed and pushed. If a capability or result is uncertain, report it explicitly rather than fabricating evidence.

## Model catalog invariants (0.9.3)

Four vendors are registered: existing Codex and ChatGPT vendor IDs, plus Work and Orchestrator. Do not advertise legacy aliases twice. Desktop catalog snapshots contain only picker labels, notices and timestamps; cache separately per mode. Never switch the Desktop mode automatically or inspect a busy/draft composer. Revalidate exact mode/model before submission. CLI and App Server catalogs must follow the selected transport; no fabricated static fallback. Hidden legacy routes are compatibility only.

Desktop may advertise previously observed baseline labels only when no verified snapshot exists, with explicit unverified metadata. Never treat the baseline as successful discovery; verified catalogs override it entirely.


## Model settings and mode navigation (0.9.5)

Keep vendor/model IDs stable. Validate native modelConfiguration/contextSize and reasoningEffort, with modelOptions compatibility. ContextSize is estimated input; add advertised reserve to recover total. The rotation ceiling is separate. Never claim verified server capacity or private token counts. Prefer exact mode menu, then explicitly opted-in return control only if idle; verify the target mode and composer before submission. No generic Back, cached-mode inference, auto-switch during discovery, or retries after submission. Native picker metadata is experimental; the sidebar remains the stable fallback.
