import { useEffect, useRef, useState } from "react";
import { formatGhs } from "../../lib/money.js";
import { isReceiptNo } from "../../lib/receiptNo.js";
import { useBackHandler } from "../browserBack.js";
import { FileActionButton, useFileAction } from "../FileActionButton.jsx";
import { posText as t } from "../i18n.js";
import { EventDetail, KeyValueRows } from "../KeyValueRows.jsx";
import { SheetHandle, SheetHeader } from "../ScreenHeader.jsx";
import { SHEET_EDGE } from "../softTile.js";
import { loadInvoice } from "./loadInvoice.js";
import { shareInvoice } from "./shareInvoice.js";

async function prepareReceipt({ sale, payment }) {
  const { makeReceiptFile } = await loadInvoice().catch((cause) => {
    throw Object.assign(new Error("The receipt chunk did not load.", { cause }), { notLoaded: true });
  });
  return makeReceiptFile({ sale, payment });
}

// rules_global.pdf_receipt, FILE AND SHEET: as the Invoice sheet. The file is made when this sheet opens, so the tap on
// Share can open the phone's share sheet at once (browsers refuse it when it comes long after the tap).
// sale or payment: the fields the text receipt is written from (receiptTemplates.js, paymentReceipts.js).
export default function ReceiptSheet({ sale, payment, onClose }) {
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const closeRef = useRef(null);
  const sharing = useFileAction();
  useBackHandler(true, onClose);

  useEffect(() => {
    let live = true;
    prepareReceipt({ sale, payment }).then((ready) => { if (live) setFile(ready); }, (error) => {
      console.error("Could not make the PDF receipt.", error);
      if (live) setProblem(error?.notLoaded ? "credit.screenNotLoaded" : "receipt.shareFailed");
    });
    return () => { live = false; };
    // The receipt of the moment the sheet was opened: a later draw of the screen does not make it again.
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    closeRef.current?.focus?.();
    return () => opener?.focus?.();
  }, []);

  // After a file that could not be made, the tap makes it again: the line says Try again.
  async function makeAndShare() {
    const ready = await prepareReceipt({ sale, payment });
    setFile(ready);
    return shareInvoice(ready);
  }

  // One share sheet at a time: a second tap while it is open would be refused (useFileAction).
  async function share() {
    setProblem("");
    try {
      await sharing.run("share", () => (file ? shareInvoice(file) : makeAndShare()));
    } catch (error) {
      console.error("Could not share or save the PDF receipt.", error);
      setProblem("receipt.shareFailed");
    }
  }

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  return (
    <div data-receipt-sheet="" className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="receipt-title" onKeyDown={handleKeyDown} className={`safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto ${SHEET_EDGE} bg-white p-5 text-left shadow-xl sm:rounded-[28px] sm:border`}>
        <SheetHandle phoneOnly />
        <SheetHeader title={t("receipt.word")} titleId="receipt-title" onClose={onClose} closeLabel={t("collect.close")} closeRef={closeRef} />
        <KeyValueRows name="receipt">
          {payment ? <>
            <EventDetail amount label={t("collect.received")} name="received">{formatGhs(payment.cashPesewas + payment.momoPesewas)}</EventDetail>
            {payment.personOwedPesewas > 0 && <EventDetail amount label={t("receipt.balanceNow")} name="balance-owed">{formatGhs(payment.personOwedPesewas)}</EventDetail>}
          </> : <>
            {isReceiptNo(sale.receiptNo) && <EventDetail label={t("receipt.number")} name="receipt-number">{sale.receiptNo}</EventDetail>}
            <EventDetail amount label={t("split.total")} name="total">{formatGhs(sale.totalPesewas)}</EventDetail>
            {sale.owedPesewas > 0 && <EventDetail amount label={t("saleRecorded.owedLabel")} name="owed">{formatGhs(sale.owedPesewas)}</EventDetail>}
          </>}
        </KeyValueRows>
        {problem && <p role="alert" className="text-[17px] text-[#0F172A]">{t(problem)}</p>}
        <FileActionButton main phase={sharing.phaseOf("share")} data-receipt-share="" disabled={(!file && problem !== "receipt.shareFailed") || sharing.busy} onClick={() => void share()} className="h-14 max-w-60 self-center">{t("invoice.share")}</FileActionButton>
      </section>
    </div>
  );
}
