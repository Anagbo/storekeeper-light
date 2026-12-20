import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { posText as t } from "./i18n.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Wiring 87 Who is selling? (shared phone, approved 5 Dec 2026): a bottom sheet on phone, the same list
// as a dialog on wide (layout only). One row per person on this phone's seller list; a row opens 88 for
// that person. A person whose seller PIN the owner has not set yet is greyed and cannot be chosen, with
// the reason under the name. Close leaves nobody chosen.

function PersonRow({ seller, onChoose }) {
  const ready = seller.pinSet;
  const reasonId = `who-selling-why-${seller.userId}`;
  return (
    <button
      type="button"
      data-seller-row={seller.userId}
      disabled={!ready}
      aria-describedby={ready ? undefined : reasonId}
      onClick={() => onChoose(seller)}
      className={`flex min-h-[64px] w-full flex-col justify-center rounded-2xl border-2 px-4 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${ready ? "border-edge-mid bg-white" : "cursor-not-allowed border-slate-200 bg-slate-50"}`}
    >
      <span className={`block break-words text-[19px] font-button ${ready ? "text-slate-900" : "text-slate-500"}`}>{seller.name}</span>
      {!ready && <span id={reasonId} className="block text-[15px] font-body text-[#475569]">{t("whoSelling.noPin")}</span>}
    </button>
  );
}

export default function WhoIsSelling({ sellers, onChoose, onClose }) {
  const wide = useWideDialogs();
  const closeRef = useRef(null);
  const sheetRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Phone: focus starts on Close, stays in the sheet, and Escape closes (the WideDialog does it on wide).
  useEffect(() => {
    if (wide || typeof document === "undefined") return undefined;
    closeRef.current?.focus?.();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...(sheetRef.current?.querySelectorAll("button:not([disabled])") ?? [])];
      if (!items.length) return;
      const active = document.activeElement;
      const inside = sheetRef.current.contains(active);
      if (event.shiftKey && (active === items[0] || !inside)) {
        event.preventDefault();
        items.at(-1).focus();
      } else if (!event.shiftKey && (active === items.at(-1) || !inside)) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [wide]);

  const body = (
    <div data-who-is-selling="" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="who-selling-title" className="min-w-0 flex-1 text-[22px] font-title text-slate-950">{t("whoSelling.title")}</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label={t("whoSelling.close")} className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 border-slate-900 bg-white text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
          <X size={24} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      {sellers.length ? (
        <div role="list" aria-labelledby="who-selling-title" className="flex flex-col gap-2">
          {sellers.map((seller) => <div role="listitem" key={seller.userId}><PersonRow seller={seller} onChoose={onChoose} /></div>)}
        </div>
      ) : (
        <p className="text-[17px] font-body text-slate-700">{t("whoSelling.nobody")}</p>
      )}
    </div>
  );

  if (wide) {
    return <WideDialog labelledBy="who-selling-title" onClose={onClose}>{body}</WideDialog>;
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" data-who-selling-sheet="">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby="who-selling-title" className="safe-bottom relative max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-[24px] bg-white p-5 shadow-2xl">
        {body}
      </section>
    </div>
  );
}
