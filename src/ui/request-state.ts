/** A non-retriable outcome for the UI bridge, not a completed model answer. */
export class DesktopRequestStateError extends Error {
  constructor(readonly kind:'busy'|'submission-uncertain', cause?:unknown) {
    super(kind==='busy'
      ? 'ChatGPT Desktop reports an active response. LV24 did not submit this request. Check the existing conversation and wait for completion before submitting again.'
      : 'LV24 could not verify the outcome after attempting to send the request. The existing ChatGPT task may still be running or completed. Inspect the same conversation and repository before sending anything again.',{cause});
    this.name='DesktopRequestStateError';
  }
}
