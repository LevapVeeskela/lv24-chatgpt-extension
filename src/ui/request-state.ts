/** A non-retriable Desktop bridge state, not a completed model answer. */
export class DesktopRequestStateError extends Error {
  constructor(readonly kind:'busy'|'submission-uncertain'|'bridge-unavailable', cause?:unknown) {
    super(kind==='busy'
      ? 'ChatGPT Desktop reports an active response. LV24 did not submit this request. Check the existing conversation and wait for completion before submitting again.'
      : kind==='bridge-unavailable'
        ? 'ChatGPT Desktop is not exposing the LV24 UI bridge at 127.0.0.1:9222. Save any unsent Desktop draft, then run the VS Code command "Restart ChatGPT app with UI bridge" (command ID: lv24-chatgpt-ui.restartApp). This closes and reopens ChatGPT with the required debugging port. No request was submitted.'
        : 'LV24 could not verify the outcome after attempting to send the request. The existing ChatGPT task may still be running or completed. Inspect the same conversation and repository before sending anything again.',{cause});
    this.name='DesktopRequestStateError';
  }
}
