// Maximum age of the oldest queued write before sending the shop's batch.
export const PUSH_MAX_WAIT_MS = 15 * 60_000;

// rules_global.sync_status (12 Dec 2026): a change to the shop record is sent at once, after this short
// pause so that quick changes (a switch flipped five times) go in one push.
export const SHOP_SETTING_SEND_MS = 1_000;

// Push window (15 minutes) plus 5 minutes before showing an amber waiting chip.
export const UNSENT_AMBER_AFTER_MS = PUSH_MAX_WAIT_MS + 5 * 60_000;

// Time between pulls while a shop with multiple (or unknown) devices is visible.
export const PULL_VISIBLE_INTERVAL_MS = 10 * 60_000;

// A sleeping server has longer to answer the first request.
export const FIRST_REQUEST_TIMEOUT_MS = 90_000;

// Deadline for requests after the first server answer.
export const REQUEST_TIMEOUT_MS = 30_000;

// Initial retry delay before jitter.
export const BACKOFF_BASE_MS = 5_000;

// Upper bound on the exponential retry delay.
export const BACKOFF_MAX_MS = 15 * 60_000;
