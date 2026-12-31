import { useState } from "react";
import { Undo2 } from "lucide-react";
import { undoReturn } from "../../db/returns.js";
import { displayName } from "../../lib/displayName.js";
import { formatQuantity } from "../../lib/quantity.js";
import { askSellerFirst } from "../../sync/sellingAs.js";
import { useBackHandler } from "../browserBack.js";
import LeaveDraftDialog from "../LeaveDraftDialog.jsx";
import { LimitedList, LIST_STEP } from "../LimitedList.jsx";
import { PosCard, PosPrimaryButton, PosResultBar, PosSecondaryButton, useTaskColumn } from "../PosComponents.jsx";
import { posText as t } from "./returnsWords.js";
import { REFUSAL_WORDS, undoableReturn, useSaleReturns } from "./useSaleReturns.js";

// The column of the return screens and of a credit sale on wide screens.
export const RETURNS_WIDTH_PX = 760;

export function Alert({ children, ...props }) {
  return children ? <p role="alert" {...props} className="text-center text-[17px] font-name text-[#0F172A]">{children}</p> : null;
}

// Undo this return, with its question: nothing is undone before the answer. returned: the return this person can undo now
// (undoableReturn), or null. button goes with the buttons of the screen; question is drawn outside their bar, which would
// keep it under what lies over the page.
// undoAsk: { id, keep }, the return the question is open for (null: none) and what changes that. It is kept with the page
// (its params), as the draft of a return is, so that a turned tablet or a window made wider leaves the question open.
export function useUndoReturn(returned, undoAsk, onUndone) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const asking = Boolean(returned) && undoAsk.id === returned.id;
  const stay = () => undoAsk.keep(null);
  useBackHandler(asking, stay);

  async function undo() {
    if (busy) return;
    stay();
    if (askSellerFirst(() => void undo())) return;
    setBusy(true);
    setFailed(false);
    try {
      await undoReturn(returned.id);
      onUndone?.();
    } catch (error) {
      console.error(`Could not undo the return ${returned.id}.`, error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    failed: failed && t("upload.saveFailed"),
    button: returned && <PosSecondaryButton type="button" tone="danger" data-return-undo="" disabled={busy} onClick={() => undoAsk.keep(returned.id)}>{t("returns.undo")}</PosSecondaryButton>,
    question: asking && <LeaveDraftDialog pair question={t("returns.undoQuestion")} stayLabel={t("sell.cancel")} leaveLabel={t("returns.undo")} onStay={stay} onLeave={() => void undo()} />
  };
}

// Return items on a sale, and before it Undo this return for the owner while the newest return of the sale stands.
// children(buttons) draws the buttons of the screen: null for a person who may not return anything of this sale. A reason
// the person can act on is said when the button is pressed.
export function ReturnGate({ saleId, undoAsk, onReturn, children }) {
  const data = useSaleReturns(saleId);
  const [asked, setAsked] = useState(false);
  const undo = useUndoReturn(data ? undoableReturn(data) : null, undoAsk, () => setAsked(false));
  const words = REFUSAL_WORDS[data?.refusal];
  if (!data || (data.refusal && !words)) return children(null);
  return (
    <>
      {children(
        <>
          {undo.button}
          <PosPrimaryButton type="button" data-return-items="" disabled={undo.busy} onClick={() => (words ? setAsked(true) : onReturn())}>
            <Undo2 size={22} aria-hidden="true" />{t("returns.title")}
          </PosPrimaryButton>
          {undo.failed && <Alert>{undo.failed}</Alert>}
          {asked && words && <Alert data-return-refused="">{t(words)}</Alert>}
        </>
      )}
      {undo.question}
    </>
  );
}

// “Receipt no. K7M2-A-0042 · Yaw Mensah”, with what the sale has of the two.
export function SaleLine({ sale, customerName, className = "" }) {
  const words = [sale.receipt_no && `${t("receipt.number")} ${sale.receipt_no}`, customerName && displayName(customerName)].filter(Boolean).join(" · ");
  return words ? <p data-return-sale="" className={`text-[17px] font-body text-[#475569] [overflow-wrap:anywhere] ${className}`}>{words}</p> : null;
}

// “Tyre × 2”: the number never stands alone on the next line.
export const lineLabel = (line, quantityMilli) => `${line.name} ×\u00a0${formatQuantity(quantityMilli, line.unit)}`;

// Label and value rows: a long label or value goes on to a second line, between two words. rows: { key, label, value, amount }.
function Rows({ rows, ...props }) {
  return (
    <PosCard readOnly {...props} className="py-1!">
      <dl className="divide-y divide-edge-soft">
        {rows.map(({ key, label, value, amount = false }) => (
          <div key={key} data-return-row={key} className="flex min-w-0 items-baseline justify-between gap-3 py-2.5 text-[17px]">
            <dt className="min-w-0 font-body text-slate-700 [overflow-wrap:anywhere]">{label}</dt>
            <dd className={amount ? "shrink-0 whitespace-nowrap font-amount text-[#0F172A]" : "min-w-min max-w-[60%] break-words text-right font-name text-[#0F172A]"}>{value}</dd>
          </div>
        ))}
      </dl>
    </PosCard>
  );
}

// A card of rows; a long list shows more on a tap. last: rows that always show, in the same card, or in one of their own
// under Show more, so that the button stays with the list.
export function RowsCard({ rows, last = [], limitKey = "", ...props }) {
  const long = rows.length > LIST_STEP;
  return (
    <>
      <LimitedList rows={rows} resetKey={limitKey} rowSelector="[data-return-row]">{(shown) => <Rows {...props} rows={long ? shown : [...shown, ...last]} />}</LimitedList>
      {long && last.length > 0 && <Rows rows={last} />}
    </>
  );
}

// The buttons of a return screen, always in sight: pinned under the page on the phone, one row at the right end of the
// panel on wide. above: what stays with them (Money back).
export function ReturnFoot({ above = null, children }) {
  const wide = Boolean(useTaskColumn());
  if (!wide) return <PosResultBar><div className="flex flex-col gap-2">{above}{children}</div></PosResultBar>;
  return (
    <div data-action-bar="panel">
      {above}
      <div data-action-buttons="">{children}</div>
    </div>
  );
}
