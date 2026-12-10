import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useIsOwner } from "../sync/role.js";
import { readResendSnapshot } from "../sync/resend.js";

export const RESEND_DONE_MS = 3000;

// The final push commits its completion alongside the remaining count. Comparing it with the time
// this view opened also catches quick resends which finish between two database observations.
export function useResendProgress({ shopId, state, resendFailed }) {
  const [openedAt] = useState(Date.now);
  const [expired, setExpired] = useState(null);
  const owner = useIsOwner();
  const snapshot = useLiveQuery(async () => (
    owner && shopId ? { shopId, ...await readResendSnapshot() } : null
  ), [owner, shopId], null);
  const current = owner && snapshot?.shopId === shopId ? snapshot : null;
  const { total, remaining, completedAt } = current ?? {};
  const completion = completedAt > openedAt ? `${shopId}:${completedAt}` : null;
  const done = total > 0 && remaining === 0 && completion && expired !== completion;

  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => setExpired(completion), RESEND_DONE_MS);
    return () => clearTimeout(timer);
  }, [done, completion]);

  if (done) return { phase: "done" };
  if (!total || !remaining) return null;
  const paused = state === "offline" || state === "signedOut" || resendFailed;
  return { phase: paused ? "paused" : "running", total, remaining, sent: Math.max(0, total - remaining) };
}
