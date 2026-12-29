import { useEffect, useRef, useState } from "react";
import { posText as t } from "./startTexts.js";
import { useOnline } from "./useOnline.js";
import { copyReceiptText, sendReceipt } from "./receiptShare.js";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

const COPIED_MS = 2000;

function WhatsAppIcon({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" className="fill-whatsapp" />
      <path d="M8.5 7.2c.3-.5.8-.5 1.1-.3l1 2c.1.3 0 .6-.2.8l-.6.7c.7 1.3 1.7 2.3 3 3l.8-.6c.2-.2.5-.2.8-.1l1.9 1c.3.2.4.6.2 1-.4 1-1.4 1.6-2.4 1.4-3.2-.7-6-3.4-6.8-6.5-.1-.6.1-1.1.3-1.6z" fill="#fff" />
    </svg>
  );
}

// The one "Copied" flag of every Copy button: show() turns it on for two seconds (a second tap starts
// the two seconds again); the timer is cleared when the screen goes. Copy receipt, and Copy code on 76.
export function useCopiedFlag() {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  function show() {
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }
  return [copied, show];
}

// State for the receipt buttons on 28, 30 and 31: Send receipt, Copy receipt ("Copied" for two
// seconds) and the offline line. `text` is the exact receipt text; `phone` addresses the app link.
// kept: { failed, setFailed } when the failed line must outlive the screen (the strip on Sell, layout_v2 point 9:
// it is kept in the sale-draft store while the strip shows).
export function useReceiptActions(text, phone = "", kept = null) {
  const online = useOnline();
  const [copied, showCopied] = useCopiedFlag();
  const [ownFailed, setOwnFailed] = useState("");
  const failed = kept ? kept.failed : ownFailed;
  const setFailed = kept ? kept.setFailed : setOwnFailed;

  async function send() {
    setFailed("");
    try {
      await sendReceipt({ text, phone, title: t("collect.receipt") });
    } catch (error) {
      console.error("Could not open WhatsApp for the receipt.", error);
      setFailed(t("receipt.sendFailed"));
    }
  }

  async function copy() {
    setFailed("");
    if (!(await copyReceiptText(text))) {
      setFailed(t("receipt.copyFailed"));
      return;
    }
    showCopied();
  }

  return { online, copied, failed, send, copy };
}

// look="other" (30, "Buttons on 30", 17 Nov 2026): the shared "other" button (PosSecondaryButton), full
// width; Send receipt keeps its WhatsApp icon. Without it (28, 31) the buttons keep their own looks; Send receipt is outlined dark exactly like Copy receipt (ITEM 24, contract SEND RECEIPT LOOK), only the WhatsApp icon is green.
export function SendReceiptButton({ onClick, disabled = false, label = t("saleRecorded.sendReceipt"), ariaLabel, look = "", className = "" }) {
  if (look === "other") {
    return (
      <PosSecondaryButton type="button" data-send-receipt="" aria-label={ariaLabel} onClick={onClick} disabled={disabled} className={`w-full ${className}`}>
        <WhatsAppIcon size={26} />
        <span>{label}</span>
      </PosSecondaryButton>
    );
  }
  // look="bare": no look of its own (the sale strip paints its buttons in the done colours).
  const painted = look === "bare" ? "" : `${SECONDARY_TINT} ${SECONDARY_DISABLED}`;
  return (
    <button type="button" data-send-receipt={look === "bare" ? "" : undefined} aria-label={ariaLabel} onClick={onClick} disabled={disabled} className={`flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-2xl ${painted} px-3 py-1 text-center text-[17px] font-button leading-tight ${className}`}>
      <WhatsAppIcon size={26} />
      <span>{label}</span>
    </button>
  );
}

export function CopyReceiptButton({ onClick, copied, disabled = false, label = t("receipt.copy"), ariaLabel, look = "", className = "" }) {
  if (look === "other") {
    return (
      <PosSecondaryButton type="button" aria-label={ariaLabel} onClick={onClick} disabled={disabled} className={`w-full ${className}`}>
        <span aria-live="polite">{copied ? t("receipt.copied") : label}</span>
      </PosSecondaryButton>
    );
  }
  // look="bare": no look of its own, as SendReceiptButton (the sale strip).
  const painted = look === "bare" ? "" : `w-full ${SECONDARY_TINT} ${SECONDARY_DISABLED}`;
  return (
    <button type="button" data-copy-receipt={look === "bare" ? "" : undefined} aria-label={ariaLabel} onClick={onClick} disabled={disabled} className={`flex h-12 items-center justify-center rounded-2xl ${painted} px-3 text-[17px] font-button ${className}`}>
      <span aria-live="polite">{copied ? t("receipt.copied") : label}</span>
    </button>
  );
}

// The quiet offline line (wiring "Receipts offline", 14 Nov 2026): it explains Send receipt, so
// each screen puts it directly under that button (8px, gap-2) and above Copy receipt. Offline only.
// A helper line (rules_global.wide_v2 HELPER LINE SIZE): 13px, phone and wide.
export function ReceiptOfflineLine({ online, className = "", wide = false }) {
  if (online) return null;
  return <p role="status" data-receipt-offline="" className={`text-center text-helper font-body text-[#475569] ${className}`}>{t("receipt.offline")}</p>;
}

// Shown when Send or Copy could not open; it is about either button, so it sits under Copy receipt.
export function ReceiptFailedLine({ failed, wide = false }) {
  if (!failed) return null;
  return <p role="alert" className={`text-center text-[17px] font-body text-[#475569]`}>{failed}</p>;
}

// Wide D11 (wiring "30, 31, 28 results", 23 Nov 2026) on the WIDE BUTTON GRID: Send receipt, Copy receipt, PDF receipt
// and, when the screen has one, Invoice in one row (styles.css data-button-row; four are two rows of two), the offline
// line full width directly under it (it still explains Send receipt), then the failed line. oneLine (28, COUNTDOWN
// LABELS ON WIDE 28): less side padding and icon gap, so "WhatsApp · 10s" and "Copy receipt · 10s" stay on one line.
export function ReceiptPair({ send, copy, pdf = null, invoice = null, online, failed, oneLine = false }) {
  return (
    <>
      <div data-receipt-pair="" className="flex flex-col gap-2">
        <div data-button-row="" data-one-line={oneLine ? "" : undefined}>
          {send}
          {copy}
          {pdf}
          {invoice}
        </div>
        <ReceiptOfflineLine online={online} wide />
      </div>
      <ReceiptFailedLine failed={failed} wide />
    </>
  );
}
