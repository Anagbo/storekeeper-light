import { useEffect, useRef, useState } from "react";
import { db } from "../../db/db.js";
import { getShopRecord } from "../../db/shops.js";
import { formatGhs } from "../../lib/money.js";
import { useBackHandler } from "../browserBack.js";
import { FileActionButton, useFileAction } from "../FileActionButton.jsx";
import { posText as t } from "../i18n.js";
import { EventDetail, KeyValueRows } from "../KeyValueRows.jsx";
import { getMerchantMomoSettings } from "../momoConfig.js";
import { SheetHandle, SheetHeader } from "../ScreenHeader.jsx";
import { SHEET_EDGE } from "../softTile.js";
import { loadInvoice } from "./loadInvoice.js";
import { invoicePayBy } from "./payBy.js";
import { shareInvoice } from "./shareInvoice.js";

// The invoice of a stored credit sale: the sale as saved, the shop as it is now. An older instalment sale
// has no first due date of its own; Pay by is then the first date of its plan, which the debt keeps (payBy.js).
async function prepareInvoice(saleId) {
  const [sale, shop, momo] = await Promise.all([db.transactions.get(saleId), getShopRecord(), getMerchantMomoSettings()]);
  const debt = sale?.debtId && !sale.firstDueDate && !sale.dueDate ? await db.debts.get(sale.debtId) : null;
  const { makeInvoiceFile } = await loadInvoice().catch((cause) => {
    throw Object.assign(new Error("The invoice chunk did not load.", { cause }), { notLoaded: true });
  });
  const file = await makeInvoiceFile({
    sale,
    // The number and the network 62 shows the customer.
    shop: { ...shop, momoReceivingNumber: momo.number, momoReceivingNetwork: momo.network },
    payBy: invoicePayBy(sale, debt)
  }).catch((cause) => {
    throw Object.assign(new Error("The invoice file could not be made.", { cause }), { notMade: true });
  });
  return {
    file,
    totalPesewas: sale.total_amount,
    paidPesewas: sale.cashReceivedPesewas + sale.momoReceivedPesewas,
    owedPesewas: sale.creditExtendedPesewas
  };
}

// rules_global.invoice: the file is made when this sheet opens, so the tap on its button can open the phone's
// share sheet at once (browsers refuse it when it comes long after the tap).
export default function InvoiceSheet({ saleId, invoiceNo, onClose }) {
  const [invoice, setInvoice] = useState(null);
  const [problem, setProblem] = useState("");
  const closeRef = useRef(null);
  const sharing = useFileAction();
  useBackHandler(true, onClose);

  useEffect(() => {
    let live = true;
    prepareInvoice(saleId).then((ready) => { if (live) setInvoice(ready); }, (error) => {
      console.error(`Could not make the invoice of sale ${saleId}.`, error);
      if (live) setProblem(error?.notMade ? "invoice.shareFailed" : error?.notLoaded ? "credit.screenNotLoaded" : "money.screenError");
    });
    return () => { live = false; };
  }, [saleId]);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    closeRef.current?.focus?.();
    return () => opener?.focus?.();
  }, []);

  // After a file that could not be made, the tap makes it again: the line says Try again.
  async function makeAndShare() {
    const ready = await prepareInvoice(saleId);
    setInvoice(ready);
    return shareInvoice(ready.file);
  }

  // One share sheet at a time: a second tap while it is open would be refused (useFileAction).
  async function share() {
    setProblem("");
    try {
      await sharing.run("share", () => (invoice ? shareInvoice(invoice.file) : makeAndShare()));
    } catch (error) {
      console.error(`Could not share or save the invoice of sale ${saleId}.`, error);
      setProblem("invoice.shareFailed");
    }
  }

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  return (
    <div data-invoice-sheet="" className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="invoice-title" onKeyDown={handleKeyDown} className={`safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto ${SHEET_EDGE} bg-white p-5 text-left shadow-xl sm:rounded-[28px] sm:border`}>
        <SheetHandle phoneOnly />
        <SheetHeader title={t("invoice.word")} titleId="invoice-title" onClose={onClose} closeLabel={t("collect.close")} closeRef={closeRef} />
        <KeyValueRows name="invoice">
          <EventDetail label={t("invoice.number")} name="invoice-number">{invoiceNo}</EventDetail>
          {invoice && <>
            <EventDetail amount label={t("credit.thisSaleRow")} name="this-sale">{formatGhs(invoice.totalPesewas)}</EventDetail>
            <EventDetail amount label={t("credit.paidToday")} name="paid-today">{formatGhs(invoice.paidPesewas)}</EventDetail>
            <EventDetail amount label={t("invoice.balance")} name="balance-owed">{formatGhs(invoice.owedPesewas)}</EventDetail>
          </>}
        </KeyValueRows>
        {problem && <p role="alert" className="text-[17px] text-[#0F172A]">{t(problem)}</p>}
        <FileActionButton main phase={sharing.phaseOf("share")} data-invoice-share="" disabled={(!invoice && problem !== "invoice.shareFailed") || sharing.busy} onClick={() => void share()} className="h-14 max-w-60 self-center">{t("invoice.share")}</FileActionButton>
      </section>
    </div>
  );
}
