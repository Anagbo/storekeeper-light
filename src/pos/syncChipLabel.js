// The words of the header's sync chip, without what works its state out (syncStatusView.js): PosComponents.jsx is in the
// first file of the app, and the state's own code is not needed there.
import { posText as t } from "./startTexts.js";

export const CHIP_KINDS = new Set(["notSent", "signIn", "waiting"]);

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
