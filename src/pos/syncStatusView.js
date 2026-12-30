import { useEffect, useRef, useState } from "react";
import { useResendProgress } from "../hooks/useResendProgress.js";
import { useSyncStatus } from "../hooks/useSyncStatus.js";
import { useShopConnection } from "../sync/connection.js";
import { posText as t } from "./startTexts.js";
import { useOnline } from "./useOnline.js";

// rules_global.sync_status (sign-in mock, 30 Nov 2026): what the header shows next to the shop name,
// from useSyncStatus(). Today's two wordings stay; amber chips appear only when something needs the
// owner. Selling never waits for any of these.
// - device: no account or never connected, or connected with records not sent yet: grey dot, "Saved on this device"
// - saved: connected, signed in and nothing unsent (pending 0): green dot, "Saved ✓"
// - syncing: a sync running for more than one second: "Syncing…" (neutral, small spinner)
// - waiting: records unsent for more than 20 minutes: amber chip "Waiting to sync (N)"
// - notSent: records the server refused: amber chip "Not sent (N)", opens 79
// - signIn: connected but signed out (session ended, device removed): amber chip "Sign in to sync", opens 74
// - offline: the browser is offline (rules_global.connection_status, as today)
export const SYNCING_AFTER_MS = 1000;
export const CHIP_KINDS = new Set(["notSent", "signIn", "waiting"]);

export function headerSyncKind({ status = {}, connected = false, online = true, syncingLong = false, resend = null }) {
  if (resend?.phase === "running") return { kind: "syncing", count: 0 };
  if (resend?.phase === "paused") return { kind: "waiting", count: resend.remaining };
  if (connected && (status.rejected ?? 0) > 0) return { kind: "notSent", count: status.rejected };
  if (connected && status.state === "signedOut") return { kind: "signIn", count: 0 };
  if (connected && status.state === "waiting") return { kind: "waiting", count: status.pending ?? 0 };
  if (!online) return { kind: "offline", count: 0 };
  if (connected && status.state === "syncing" && syncingLong) return { kind: "syncing", count: 0 };
  if (connected && status.state !== "signedOut" && (status.pending ?? 0) === 0) return { kind: "saved", count: 0 };
  // Connected with records still unsent within the 20-minute window: grey, as on a device alone.
  return { kind: "device", count: 0 };
}

export function syncChipLabel({ kind, count }) {
  if (kind === "notSent") return t("status.notSent", { count });
  if (kind === "signIn") return t("status.signInToSync");
  if (kind === "waiting") return t("status.waiting", { count });
  return "";
}

// The words drawn on the chip: below 400px (layout.narrow) the waiting chip reads "Waiting (N)"; every
// other chip keeps its label. The accessible name is always syncChipLabel (the full wording).
export function syncChipShownLabel(sync, narrow = false) {
  return narrow && sync.kind === "waiting" ? t("status.waitingShort", { count: sync.count }) : syncChipLabel(sync);
}

// The route a chip opens ("" for the waiting chip: it explains in place).
export function syncChipRoute(kind) {
  if (kind === "notSent") return "NotSent";
  if (kind === "signIn") return "SignIn";
  return "";
}

export function useHeaderSyncStatus() {
  const status = useSyncStatus();
  const resend = useResendProgress(status);
  const { connected } = useShopConnection();
  const online = useOnline();
  const [syncingLong, setSyncingLong] = useState(false);
  const syncing = status.state === "syncing";
  useEffect(() => {
    if (!syncing) {
      setSyncingLong(false);
      return undefined;
    }
    const timer = setTimeout(() => setSyncingLong(true), SYNCING_AFTER_MS);
    return () => clearTimeout(timer);
  }, [syncing]);
  // Each try to send takes the state from waiting to syncing and back, often within 0.1 s. Until it counts as syncing
  // (the second above) the strip stays, or the whole page jumps by its height under a finger.
  const waited = useRef(false);
  if (!syncing) waited.current = status.state === "waiting";
  const stillWaiting = syncing && !syncingLong && waited.current && (status.pending ?? 0) > 0;
  const shown = stillWaiting ? { ...status, state: "waiting" } : status;
  return { ...headerSyncKind({ status: shown, connected: connected === true, online, syncingLong, resend }), resend };
}
