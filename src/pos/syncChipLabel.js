// The words of the header's sync chip, without what works its state out (syncStatusView.js): PosComponents.jsx is in the
// first file of the app, and the state's own code is not needed there.
import { posText as t } from "./startTexts.js";

// The states that need the owner: amber.
export const CHIP_KINDS = new Set(["notSent", "signIn", "waiting"]);

// The state the chip draws. Green (saved) only when the state says so: anything unknown is grey, never green.
export function syncChipKind(sync) {
  return CHIP_KINDS.has(sync?.kind) || sync?.kind === "syncing" || sync?.kind === "saved" ? sync.kind : "device";
}

// The full wording: drawn from 768px, and the accessible name at every size.
export function syncChipLabel(sync) {
  const kind = syncChipKind(sync);
  if (kind === "notSent") return t("status.notSent", { count: sync.count });
  if (kind === "signIn") return t("status.signInToSync");
  if (kind === "waiting") return t("status.waiting", { count: sync.count });
  if (kind === "syncing") return t("app.syncing");
  return kind === "saved" ? t("status.savedCheck") : t("status.savedOnDevice");
}

// Beside the icon on a phone: the number, or Sign in. The calm states are the icon alone.
export function syncChipShortLabel(sync) {
  const kind = syncChipKind(sync);
  if (kind === "signIn") return t("auth.signIn");
  return kind === "notSent" || kind === "waiting" ? `(${sync.count})` : "";
}
