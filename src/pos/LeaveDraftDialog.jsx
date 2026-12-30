import { useEffect, useRef } from "react";
import { formatGhs } from "../lib/money.js";
import { posText as t } from "./startTexts.js";
import { LeaveButton, PosPrimaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { QUESTION_EDGE } from "./softTile.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Wiring 16 (11 Nov 2026): leaving a sale draft that holds MoMo money already received asks first.
// Stay is the default (focused first, and what Escape and the phone back do); only Leave continues.
// `question` replaces the MoMo text for other drafts (wide Items D8: unsaved changes in the pane).
// `leaveLabel` replaces Leave (Switch on the shop switch question, wiring 85); `stayLabel` replaces Stay (Back on
// Undo this sale?, rules_global.undo_cash_sale).
// `onDismiss`: what Escape and a scrim click answer, when that is not the main button (17's price level question,
// where the second answer is the one that changes nothing). Without it, Stay.
// `narrowOnWide`: on wide the two buttons are 240px at the right of the dialog, not as wide as it (17's price level
// question; the other questions keep sweep_30b point 33).
// `pair`, `note`: the same file again (rules_global.upload_stock point 5). The second answer comes first and Stay, the main
// button, last: on the phone under it, on wide beside it, at the right. `note` is a line under the question.
// `busy`: what was answered is being done (Undo this upload?, rules_global.upload_undo): both buttons wait.
export default function LeaveDraftDialog({ amountPesewas, question, note, leaveLabel, stayLabel, onStay, onLeave, onDismiss = onStay, narrowOnWide = false, pair = false, busy = false }) {
  const stayRef = useRef(null);
  const leaveRef = useRef(null);
  const wideDialog = useWideDialogs();

  // On wide the WideDialog starts focus (Stay, autoFocus) and returns it.
  useEffect(() => {
    if (wideDialog || typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    stayRef.current?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
    } else if (event.key === "Tab") {
      // Keep Tab inside the two choices while the question is open.
      event.preventDefault();
      const goingBack = Boolean(event.shiftKey);
      const active = typeof document === "undefined" ? null : document.activeElement;
      const onStayButton = active === stayRef.current;
      (onStayButton !== goingBack ? leaveRef : stayRef).current?.focus();
    }
  }

  // open_text_sweep (17 Nov 2026): the shared main and leave buttons (Leave goes without doing it), kept 60px.
  const stay = (
    <PosPrimaryButton ref={stayRef} type="button" autoFocus disabled={busy} onClick={onStay} className="min-h-[60px]!">
      {stayLabel ?? t("leaveDraft.stay")}
    </PosPrimaryButton>
  );
  const leave = (
    <LeaveButton ref={leaveRef} disabled={busy} onClick={onLeave} className="min-h-[60px]!">
      {leaveLabel ?? t("leaveDraft.leave")}
    </LeaveButton>
  );
  const buttons = pair
    ? <div data-question-pair="" className={`grid gap-3 ${wideDialog ? "grid-cols-2" : ""}`}>{leave}{stay}</div>
    : <>{stay}{leave}</>;
  const body = (
    <>
        <CardTitle as="h2" id="leave-draft-question" className="[overflow-wrap:anywhere]">
          {question ?? t("leaveDraft.receivedMomo", { amount: formatGhs(amountPesewas) })}
        </CardTitle>
        {note && <p id="leave-draft-note" className="text-[17px] font-body text-[#475569]">{note}</p>}
        {wideDialog && narrowOnWide ? <div className="flex w-60 max-w-full flex-col gap-3 self-end">{buttons}</div> : buttons}
    </>
  );
  // wide_layout.page_types.dialog: on wide the shared WideDialog; Escape and a scrim click are Stay.
  if (wideDialog) {
    return (
      <WideDialog role="alertdialog" labelledBy="leave-draft-question" describedBy={note ? "leave-draft-note" : undefined} onClose={onDismiss}>
        <div className="flex min-w-0 flex-col gap-3">{body}</div>
      </WideDialog>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 sm:items-center">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="leave-draft-question"
        aria-describedby={note ? "leave-draft-note" : undefined}
        onKeyDown={handleKeyDown}
        className={`safe-bottom flex w-full min-w-0 max-w-md flex-col gap-3 ${QUESTION_EDGE} bg-white p-5 shadow-2xl`}
      >
        {body}
      </section>
    </div>
  );
}
