import { useState } from "react";
import { posText as t } from "../startTexts.js";
import { PosSecondaryButton } from "../PosComponents.jsx";
import { loadReceiptSheet } from "./loadInvoice.js";

// rules_global.pdf_receipt: "PDF receipt" after Copy receipt on 30 (the Details view too), 31 and 28, only where Send
// receipt is; never on the sell strip. sale or payment: the fields the text receipt is written from. The sheet is
// loaded on the tap. As wide as what is around it: the phone's stack, or its column of the WIDE BUTTON GRID.
// label: 28 shows the countdown of Undo in it, as in its other receipt buttons; the name stays "PDF receipt".
export default function PdfReceiptButton({ sale, payment, disabled = false, label = t("receipt.pdf") }) {
  const [open, setOpen] = useState(false);
  const [Sheet, setSheet] = useState(null);
  const [failed, setFailed] = useState(false);
  if (!sale && !payment) return null;

  function show() {
    setFailed(false);
    setOpen(true);
    if (Sheet) return;
    loadReceiptSheet().then((file) => setSheet(() => file.default), (error) => {
      console.error("The receipt sheet did not load.", error);
      setOpen(false);
      setFailed(true);
    });
  }

  return (
    <>
      <PosSecondaryButton type="button" data-pdf-receipt="" aria-label={label === t("receipt.pdf") ? undefined : t("receipt.pdf")} disabled={disabled} onClick={show} className="h-14 w-full">{label}</PosSecondaryButton>
      {failed && <p role="alert" className="text-[17px] text-[#0F172A]">{t("credit.screenNotLoaded")}</p>}
      {open && Sheet && <Sheet sale={sale} payment={payment} onClose={() => setOpen(false)} />}
    </>
  );
}
