import { useState } from "react";
import { useCan } from "../../sync/role.js";
import { posText as t } from "../startTexts.js";
import { PosSecondaryButton } from "../PosComponents.jsx";
import { loadInvoiceSheet } from "./loadInvoice.js";

// rules_global.invoice: "Invoice" on the credit-sale result screens (31, and 30 for a part-paid sale) and on the
// sale's card on 29/43. Only for a person who may, and only for a sale that took an invoice number (a cash
// sale, an older credit sale and a phone with no shop code have none). The sheet is loaded on the tap.
// fullWidth: on the phone (30, 31 and the card on 29/43), as wide as what is around it; 240px at most on wide.
export default function InvoiceButton({ saleId, invoiceNo, fullWidth = false, className = "" }) {
  const allowed = useCan("invoices");
  const [open, setOpen] = useState(false);
  const [Sheet, setSheet] = useState(null);
  const [failed, setFailed] = useState(false);
  if (!allowed || !saleId || !invoiceNo) return null;

  function show() {
    setFailed(false);
    setOpen(true);
    if (Sheet) return;
    loadInvoiceSheet().then((file) => setSheet(() => file.default), (error) => {
      console.error("The invoice sheet did not load.", error);
      setOpen(false);
      setFailed(true);
    });
  }

  return (
    <>
      <PosSecondaryButton type="button" data-invoice-button="" onClick={show} className={`h-14 w-full ${fullWidth ? "" : "max-w-60"} ${className}`}>{t("invoice.word")}</PosSecondaryButton>
      {failed && <p role="alert" className="text-[17px] text-[#0F172A]">{t("credit.screenNotLoaded")}</p>}
      {open && Sheet && <Sheet saleId={saleId} invoiceNo={invoiceNo} onClose={() => setOpen(false)} />}
    </>
  );
}
