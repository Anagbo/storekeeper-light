import { useEffect, useRef } from "react";
import { chargeDraft, takeChargeClosed } from "./saleDraft.js";

// layout_v2 point 8 step b, on the phone's Sell roots (20 and 15): the Review and pay sheet and Sell.
// - The sheet was just closed (Back, the phone's back, the dim area): focus goes back to Next.
// - The sheet was open when the person went away (chargeOpen in the sale-draft store) and Sell shows again (a
//   tab, the start): the sale is in progress, so the sheet opens again, by Sell's own Next (openCharge), once
//   Next could be pressed (ready).
// enabled: false on wide and for the Sell drawn under the sheet.
export function useChargeSheet({ enabled, ready, openCharge, nextRef }) {
  const checked = useRef(false);
  // Taken when Sell shows; Next may still be off while the items load, so the focus waits for it.
  const focusNext = useRef(null);
  if (focusNext.current === null) focusNext.current = Boolean(enabled) && takeChargeClosed();
  useEffect(() => {
    if (!enabled || !ready || checked.current) return;
    checked.current = true;
    if (focusNext.current) {
      focusNext.current = false;
      nextRef.current?.focus?.({ preventScroll: true });
      return;
    }
    if (chargeDraft().chargeOpen) openCharge();
  }, [enabled, ready]);
}
