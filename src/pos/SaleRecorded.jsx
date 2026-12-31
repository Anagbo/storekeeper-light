import { useEffect, useMemo, useRef, useState } from "react";
import { db } from "../db/db.js";
import { saleUndoState } from "../db/sales.js";
import { isUndoableCashSale, isViewableSale } from "./saleView.js";
import { useSaleUndo } from "./saleUndo.js";
import { useBackHandler } from "./browserBack.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { Check, Plus, Undo2 } from "lucide-react";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { formatGhs } from "../lib/money.js";
import { PosActionBar, PosCard, PosPage, PosPrimaryButton, PosResultBar, PosSecondaryButton, RESULT_BAR_PAGE, useTaskColumn } from "./PosComponents.jsx";
import { enterMeansNewSale } from "./resultKeys.js";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { StripCard, StripTable } from "./Strips.jsx";
import { posText as t } from "./i18n.js";
import { displayName } from "../lib/displayName.js";
import { useCan } from "../sync/role.js";
import { useLazyPart } from "./lazyScreens.jsx";
import InvoiceButton from "./invoice/InvoiceButton.jsx";
import { getSaleReceiptDetails } from "./saleReceipt.js";
import PdfReceiptButton from "./invoice/PdfReceiptButton.jsx";
import { getSaleReceiptText, isReceiptTemplatesEnabled, saleReceiptFields } from "./receiptTemplates.js";
import { getMomoDisplayLabel } from "./momoMapping.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { formatQuantity } from "../lib/quantity.js";
import { CopyReceiptButton, ReceiptFailedLine, ReceiptOfflineLine, ReceiptPair, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";

// The receipt details and text, or null when the record cannot give them. 30 opens only after the
// sale is saved, so a bad record must not hide that: it is logged with the sale id instead.
// nowOwesPesewas: the person’s balance after this sale (creditResult.totalDebtPesewas), the receipt’s Now owes.
function readReceipt(transaction, shopName, nowOwesPesewas) {
  try {
    const options = Number.isSafeInteger(nowOwesPesewas) ? { nowOwesPesewas } : {};
    return {
      details: getSaleReceiptDetails(transaction),
      receiptText: getSaleReceiptText(transaction, shopName, options),
      // The PDF receipt: the same fields as the text. Without the receipts flag there is neither.
      pdfFields: isReceiptTemplatesEnabled() ? saleReceiptFields(transaction, shopName, options) : null
    };
  } catch (error) {
    console.warn(`Sale ${transaction?.id ?? "(no id)"} was saved, but its receipt could not be built.`, error);
    return null;
  }
}

function SaleSaved({ onDone }) {
  const wide = Boolean(useTaskColumn());
  return (
    <PosPage className="flex flex-col gap-3">
      <section className="pt-2 text-center">
        <div data-check-circle="" className="mx-auto mb-3 grid h-20 w-20 place-items-center rounded-full bg-status-green-900 text-white">
          <Check size={56} aria-hidden="true" />
        </div>
        <ScreenHeader title={t("saleRecorded.savedFallback")} wide={wide} />
      </section>
      <PosActionBar>
        <PosPrimaryButton type="button" onClick={onDone} className="mt-auto h-[68px] text-2xl">
          {t("saleRecorded.done")}
        </PosPrimaryButton>
      </PosActionBar>
    </PosPage>
  );
}

// layout_v2 points 9 and 11 (V2-4) VIEW MODE: Details on the strip and a tappable row on 24 open 30 for a sale saved
// earlier, loaded by its id (db.transactions.get) with its stored lines, payments and receipt number; the receipt
// uses the current shop name, as today. Only a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo split
// (isViewableSale): everything 30 shows for them is in the record. Send receipt and Copy as on 30; no New sale;
// Done returns to where it was opened (onDone: Back). An undone cash sale is read as undone before anything shows.
// onReturn: Return items (2.5.0), for a person who may record returns; the button and its rules are in the returns group.
// undoAsk: its question Undo this return?, kept by PosApp (ReturnParts.jsx).
export function SaleRecordedView({ saleId, shopName, undoAsk, onDone, onReturn }) {
  const [state, setState] = useState({ status: "loading", transaction: null, undone: false });
  useEffect(() => {
    let live = true;
    db.transactions.get(saleId).then(async (record) => ({
      status: "ready",
      transaction: isViewableSale(record) ? record : null,
      undone: isUndoableCashSale(record) && (await saleUndoState(record)).undone
    })).then(
      (ready) => { if (live) setState(ready); },
      (error) => {
        console.error(`Could not load sale ${saleId}.`, error);
        if (live) setState({ status: "ready", transaction: null });
      }
    );
    return () => { live = false; };
  }, [saleId]);
  if (state.status === "loading") return <PosPage><p role="status">{t("app.loadingScreen")}</p></PosPage>;
  if (!state.transaction) return <SaleSaved onDone={onDone} />;
  return <SaleRecorded viewMode knownUndone={state.undone} transaction={state.transaction} shopName={shopName} undoAsk={undoAsk} onDone={onDone} onReturn={onReturn} />;
}

// rules_global.undo_cash_sale points 3, 6 and 7: Undo of a cash sale on 30, the owner only. Straight after the sale
// (wide) ten seconds with the countdown of 28; in view mode (Details) it asks first, and it is off with its reason
// line on another day or when the stock was counted since.
// wide: Undo is a row of its own on the WIDE BUTTON GRID, as on 28.
function UndoSale({ undo, viewMode, wide }) {
  const [asking, setAsking] = useState(false);
  useBackHandler(asking, () => setAsking(false));
  if (!undo.shown && !undo.message) return null;
  return (
    <div className="flex flex-col gap-2" data-button-row={wide ? "" : undefined}>
      {undo.shown && (
        <PosSecondaryButton type="button" tone="danger" data-sale-undo="" aria-label={t("collect.undo")} disabled={undo.disabled} onClick={() => (viewMode ? setAsking(true) : undo.undo())} className="w-full">
          <Undo2 size={22} aria-hidden="true" /> {t("collect.undo")}{undo.seconds > 0 ? ` · ${undo.seconds}s` : ""}
        </PosSecondaryButton>
      )}
      {undo.message && <p role="alert" data-sale-undo-message="" className="text-center text-[17px] font-name text-[#0F172A]">{undo.message}</p>}
      {asking && undo.shown && (
        <LeaveDraftDialog
          question={t("saleUndo.question")}
          stayLabel={t("saleUndo.back")}
          leaveLabel={t("collect.undo")}
          onStay={() => setAsking(false)}
          onLeave={() => { setAsking(false); undo.undo(); }}
        />
      )}
    </div>
  );
}

export default function SaleRecorded({ transaction, creditResult, shopName, onDone, onNewSale, undoAsk, onReturn, viewMode = false, knownUndone = false }) {
  const undo = useSaleUndo(transaction, viewMode ? "details" : "strip", knownUndone);
  const ReturnGate = useLazyPart("returns", "ReturnGate", useCan("record_returns") && Boolean(onReturn) && !undo.undone);
  const receipt = useMemo(() => readReceipt(transaction, shopName, creditResult?.totalDebtPesewas), [transaction, shopName, creditResult?.totalDebtPesewas]);
  // A customer with a valid saved number (a sale with a part owed) is messaged directly; else the share sheet.
  const actions = useReceiptActions(receipt?.receiptText ?? "", toInternationalPhone(creditResult?.phone ?? transaction?.customer_phone) ?? "");
  // Wide D11: the task column panel (PosApp). Enter is New sale (resultKeys.js says when it is not).
  const wide = Boolean(useTaskColumn());
  const newSaleRef = useRef(onNewSale);
  newSaleRef.current = onNewSale;
  useEffect(() => {
    const win = globalThis.window;
    if (!wide || !receipt || viewMode || !win?.addEventListener) return undefined;
    function onKey(event) {
      if (!enterMeansNewSale(event)) return;
      event.preventDefault();
      newSaleRef.current?.();
    }
    win.addEventListener("keydown", onKey);
    return () => win.removeEventListener("keydown", onKey);
  }, [wide, Boolean(receipt), viewMode]);
  if (!receipt) return <SaleSaved onDone={onDone} />;
  const { details, receiptText } = receipt;
  // Records saved before MoMo verification was stored keep the translated plain label.
  const momoLabel = transaction?.momoVerification ? getMomoDisplayLabel(transaction) : t("saleRecorded.method.momo");
  const when = new Date(details.timestamp);
  const time = formatTime(when);
  const dateLabel = formatDate(when) === formatDate(new Date())
    ? t("saleRecorded.today")
    : formatDate(when);

  // Send receipt shows only with VITE_ENABLE_POS_RECEIPTS on (FEATURE_FLAGS.SHOW_POS_RECEIPTS), never for an undone sale.
  const receiptsOn = isReceiptTemplatesEnabled() && !undo.undone;
  const owedPesewas = transaction?.creditExtendedPesewas ?? 0;
  const paidPesewas = details.cashReceivedPesewas + details.momoReceivedPesewas;
  // Wiring 30: with an earlier balance one quiet line shows the customer's total (the figure 31 and Home show).
  const earlierBalance = creditResult?.previousDebtPesewas > 0 && Number.isSafeInteger(creditResult?.totalDebtPesewas);
  const isSplit = details.paymentMethod === "split";
  const customerName = transaction?.customer_name ?? transaction?.customerName ?? "";
  const SaleCard = details.items.length ? StripCard : PosCard;
  // Nothing for a cash sale (it has no invoice number).
  const invoice = <InvoiceButton saleId={transaction.id} invoiceNo={transaction.invoice_no} fullWidth={!wide} className="self-center" />;
  // rules_global.pdf_receipt: with Send receipt and Copy receipt, after them.
  const pdf = receiptsOn && <PdfReceiptButton sale={receipt.pdfFields} />;

  // Return items is the main button of an earlier sale: last on the phone; on wide the last of the footer's one row, after
  // Send receipt and Copy receipt, with the others in a row above it.
  const wideWithReturn = (returnItems) => (
    <>
      <div data-button-row="" className="justify-end!">
        {pdf}
        {invoice}
        <PosSecondaryButton type="button" onClick={onDone}>{t("saleRecorded.done")}</PosSecondaryButton>
      </div>
      <PosActionBar
        grid
        secondary={receiptsOn && <>
          <SendReceiptButton look="other" onClick={() => void actions.send()} />
          <CopyReceiptButton look="other" onClick={() => void actions.copy()} copied={actions.copied} />
        </>}
        reason={receiptsOn && <><ReceiptOfflineLine online={actions.online} /><ReceiptFailedLine failed={actions.failed} /></>}
      >
        {returnItems}
      </PosActionBar>
    </>
  );
  // The buttons with Return items, or without it (null).
  const withReturn = (draw) => (ReturnGate ? <ReturnGate saleId={transaction.id} undoAsk={undoAsk} onReturn={onReturn}>{draw}</ReturnGate> : draw(null));

  return (
    // Phone, a sale just made: New sale is pinned (PosResultBar). The Details view of an earlier sale has none.
    <PosPage className={`${wide || viewMode ? "" : RESULT_BAR_PAGE} flex flex-col gap-3`}>
      <section className="pt-2 text-center">
        {/* Undone: the owner's label takes the place of Sale recorded, and the green tick goes. */}
        <div data-check-circle="" className={`mx-auto mb-3 grid h-20 w-20 place-items-center rounded-full ${undo.undone ? "bg-[#E2E8F0] text-[#475569]" : "bg-status-green-900 text-white"}`}>
          {undo.undone ? <Undo2 size={48} aria-hidden="true" /> : <Check size={56} aria-hidden="true" />}
        </div>
        <ScreenHeader title={t(undo.undone ? "saleUndo.undone" : "saleRecorded.title")} wide={wide} titleProps={{ "data-sale-undone": undo.undone ? "" : undefined }} />
        {/* Wide: the one hero number (wide_layout.design_principles, 56px bold 700). */}
        <p data-result-amount="" className={`amount-fit-container ${undo.undone ? "text-[#475569]" : ""} ${wide ? "text-[56px] font-amount-big leading-tight" : "text-4xl font-amount-big"}`}>{formatGhs(details.amountPesewas)}</p>
        <p className="text-helper text-slate-700">{dateLabel} · {time}</p>
      </section>

      {/* The item lines are strips (rules_global.strips); how it was paid stands under them on the tint. A sale with no
          items has no list, and its card is as it was. */}
      <SaleCard {...(details.items.length ? { className: "gap-2" } : { readOnly: true, className: "space-y-2" })} data-sale-card="">
        {details.items.length ? (
          <StripTable
            columns={[{ id: "item" }, { id: "amount" }]}
            rows={details.items.map((item, index) => ({
              key: `${item.name}-${index}`,
              "data-sale-line": "",
              cells: { item: `${item.name} × ${formatQuantity(item.quantityMilli, item.unit)}`, amount: formatGhs(item.amountPesewas) },
              helper: item.subtitle
            }))}
          />
        ) : (
          <div className="flex justify-between gap-3 text-lg">
            <span>{t("saleRecorded.sale")}</span>
            <strong className="font-amount">{formatGhs(details.amountPesewas)}</strong>
          </div>
        )}
        <div className="border-t-2 border-dashed border-edge-dim pt-2">
          {/* A split, or a sale with a part on credit (Owe on 16): each paid part, then what is still owed.
              A zero part is left out unless the sale is a Cash + MoMo split. */}
          {isSplit || owedPesewas > 0 ? (
            <div className="flex flex-col gap-1 text-lg">
              {[[t("saleRecorded.method.cash"), details.cashReceivedPesewas], [momoLabel, details.momoReceivedPesewas]].map(([label, pesewas]) => pesewas > 0 && (
                <div key={label} className="flex justify-between gap-2">
                  <span>{label}</span>
                  <strong className="font-amount">{formatGhs(pesewas)}</strong>
                </div>
              ))}
              {owedPesewas > 0 && (
                <div className={paidPesewas > 0 || isSplit ? "border-t-2 border-dashed border-edge-dim pt-1" : undefined}>
                  {/* Owe line on 30 (final, 17 Nov 2026): the last row of the sale card. Label "{Name} owes" with "from
                      this sale" small and grey under it; the amount on the right, centred against them. A long name
                      goes on to a second line, never cut (sweep_30b point 42). */}
                  <div data-owe-row="" className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span data-owe-label="" className="block leading-snug [overflow-wrap:anywhere]">
                        {customerName ? t("saleRecorded.owesLabel", { name: displayName(customerName) }) : t("saleRecorded.owedLabel")}
                      </span>
                      <span data-owe-sub="" className="block text-helper font-body text-[#475569]">{t("saleRecorded.fromThisSale")}</span>
                    </span>
                    <strong data-owe-amount="" className="shrink-0 whitespace-nowrap font-amount text-[#0F172A]">{formatGhs(owedPesewas)}</strong>
                  </div>
                  {/* Total owed on 30 (21 Nov 2026): a key-value row like the other rows of the card, under its own
                      dashed divider, only when the customer had an earlier balance (otherwise it would equal the
                      owed amount above it). */}
                  {earlierBalance && creditResult.totalDebtPesewas !== owedPesewas && (
                    <div data-total-owed="" className="mt-1 flex justify-between gap-2 border-t-2 border-dashed border-edge-dim pt-1">
                      <span>{t("saleRecorded.totalOwed")}</span>
                      <strong data-total-owed-amount="" className="shrink-0 whitespace-nowrap font-amount">{formatGhs(creditResult.totalDebtPesewas)}</strong>
                    </div>
                  )}
                </div>
              )}
            </div>
            ) : (
              <div className="flex justify-between gap-2 text-lg">
                <span>{details.paymentMethod === "momo" ? momoLabel : t(`saleRecorded.method.${details.paymentMethod}`)}</span>
                <strong className="font-amount">{formatGhs(details.amountPesewas)}</strong>
              </div>
            )}
        </div>
      </SaleCard>

      <UndoSale undo={undo} viewMode={viewMode} wide={wide} />

      {/* Buttons on 30 (17 Nov 2026) and PHONE STACK ON 30 (25 Dec 2026): on the phone all stacked, full width, never
          side by side. Send receipt (other, WhatsApp icon), the offline line 8px under it, Copy receipt (other),
          PDF receipt (other), Invoice (where offered), Done (other), New sale (main). The receipt buttons only with the receipts flag on. */}
      {/* As on 31: the stack follows the card and the main button sits at the bottom. */}
      {/* Wide D11 on the WIDE BUTTON GRID: Send, Copy and Invoice in one row with the offline line under it, then the
          action bar with Done and New sale (main), centred in the same columns; the same buttons as the phone. Without
          the receipts flag Invoice stands in the footer's row, never alone. */}
      {withReturn((returnItems) => (wide ? (returnItems ? wideWithReturn(returnItems) :
        <>
          {receiptsOn && (
            <ReceiptPair
              send={<SendReceiptButton look="other" onClick={() => void actions.send()} />}
              copy={<CopyReceiptButton look="other" onClick={() => void actions.copy()} copied={actions.copied} />}
              pdf={pdf}
              invoice={invoice}
              online={actions.online}
              failed={actions.failed}
            />
          )}
          <PosActionBar grid secondary={<>
            {!receiptsOn && invoice}
            <PosSecondaryButton type="button" className="w-full" onClick={onDone}>{t("saleRecorded.done")}</PosSecondaryButton>
          </>}>
            {!viewMode && (
              <PosPrimaryButton type="button" onClick={onNewSale} className="h-[68px] text-2xl">
                <Plus size={28} aria-hidden="true" />{t("saleRecorded.newSale")}
              </PosPrimaryButton>
            )}
          </PosActionBar>
        </>
      ) : <>
      {/* The stack is 8px apart, as on 31: with the offline line, 30 still fits 360x740 (owner, 20 Nov 2026). */}
      <div className="flex flex-col gap-2">
        {receiptsOn && (
          <div className="flex flex-col gap-2">
            <SendReceiptButton look="other" onClick={() => void actions.send()} />
            <ReceiptOfflineLine online={actions.online} />
          </div>
        )}
        {receiptsOn && <CopyReceiptButton look="other" className="h-14!" onClick={() => void actions.copy()} copied={actions.copied} />}
        {receiptsOn && <ReceiptFailedLine failed={actions.failed} />}
        {pdf}
        {invoice}
        <PosSecondaryButton type="button" className="h-14! w-full" onClick={onDone}>
          {t("saleRecorded.done")}
        </PosSecondaryButton>
        {returnItems}
      </div>
      {/* View mode (V2-4): no New sale, the next sale is already open on Sell. */}
      {!viewMode && (
        <PosResultBar>
          <PosPrimaryButton type="button" onClick={onNewSale} className="h-[68px] text-2xl">
            <Plus size={28} aria-hidden="true" />{t("saleRecorded.newSale")}
          </PosPrimaryButton>
        </PosResultBar>
      )}
      </>))}
    </PosPage>
  );
}
