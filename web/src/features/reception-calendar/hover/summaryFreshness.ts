// How long a summary a card read stays fresh: shorter than the api's 5-minute coalescing of `hover_view`, so a card shown
// after a logged window has passed always reads, and logs, again.
export const SUMMARY_FRESH = 120_000
