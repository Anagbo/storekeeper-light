import { useState } from "react";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { posText as t } from "./i18n.js";
import AddPhoneForWhatsApp from "./AddPhoneForWhatsApp.jsx";
import { CopyReceiptButton, ReceiptFailedLine, ReceiptOfflineLine, ReceiptPair, SendReceiptButton, useReceiptActions } from "./ReceiptActions.jsx";

// rules_global.saved_credit_layout (25 Nov 2026): the one receipt block for "Saved as credit", shared by
// Sell → Owe (CreditSaved) and Add debt (ManualDebtSaved) so the two cannot drift. Send receipt is always
// there: with a valid phone it opens that person's chat, without one openWhatsApp opens the share sheet.
// Only without a phone the dashed "+ Add phone number" sits under it. Copy receipt is optional (showCopy).
export function useSavedCreditPhone(initialPhone) {
  const [addedContact, setAddedContact] = useState(null);
  const phone = addedContact?.phone || initialPhone || "";
  return { phone, hasPhone: Boolean(toInternationalPhone(phone)), setAddedContact };
}

// invoice and details: wide only (WIDE BUTTON GRID), where Invoice joins Send and Copy's row and See details stands
// beside + Add phone number. On the phone the caller puts them under this block.
export default function SavedCreditReceiptActions({ text, phone, hasPhone, customer, onSaveCustomerContact, onSaved, wide = false, showCopy = true, invoice = null, details = null }) {
  const actions = useReceiptActions(text, toInternationalPhone(phone) ?? "");
  const addPhone = (
    <AddPhoneForWhatsApp customer={customer} onSaveCustomerContact={onSaveCustomerContact} onSaved={onSaved} label={t("collect.addPhoneForReceipt")} />
  );
  if (wide) {
    return (
      <>
        <ReceiptPair
          send={<SendReceiptButton onClick={() => void actions.send()} className="min-h-14 w-full" />}
          copy={showCopy ? <CopyReceiptButton onClick={() => void actions.copy()} copied={actions.copied} className="h-14!" /> : null}
          invoice={invoice}
          online={actions.online}
          failed={actions.failed}
        />
        <div data-button-row="">
          {!hasPhone && addPhone}
          {details}
        </div>
      </>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-2">
        <SendReceiptButton onClick={() => void actions.send()} className="w-full" />
        <ReceiptOfflineLine online={actions.online} />
      </div>
      {showCopy && <CopyReceiptButton onClick={() => void actions.copy()} copied={actions.copied} />}
      <ReceiptFailedLine failed={actions.failed} />
      {/* BUTTON ORDER ON SAVED AS CREDIT (14 Dec 2026): Send, Copy, then + Add phone number; the caller adds See details and Done. */}
      {!hasPhone && addPhone}
    </>
  );
}
