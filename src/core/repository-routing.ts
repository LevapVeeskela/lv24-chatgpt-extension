/** Advisory policy for the native agent's own connected tools, not a connector
 * implementation in VS Code. Never authorize publishing or replay on failure. */
export function repositoryPolicy(repo: unknown): string {
  const valid=typeof repo==='string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : '';
  return [
    'Repository access policy for tasks that require file or repository operations:',
    'Prefer the authorized Remote Desktop Commander for the local workspace; verify access with a read-only check.',
    'If it is unavailable before any changes, use the GitHub connector only when it is connected and the exact repository and branch are verified.',
    valid ? 'Configured GitHub repository: '+valid+'. Verify the branch and current commit before editing.' :
      'No GitHub repository mapping is configured. Ask the user for the exact owner/repository and branch if local access is unavailable.',
    'If GitHub is not connected, ask the user to connect it in the active ChatGPT or Codex environment and publish the repository if needed. Do not create or publish a repository without explicit authorization.',
    'Never treat a disconnected or failed request as proof that no changes occurred. After an uncertain write, reconcile state before switching tools. Do not automatically repeat operations.',
    'GitHub operations affect the remote repository, not unpushed local files. Report which access path was used.'
  ].join('\n');
}
