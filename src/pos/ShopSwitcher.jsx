import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { posText as t } from "./i18n.js";
import { AddButton, PosStatusTag } from "./PosComponents.jsx";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Wiring 85 Your shops (approved 2 Dec 2026): a bottom sheet over the Menu on phone; on the rail and the
// sidebar the shop block opens the same list as a dialog (layout only). Shown only to an owner with two
// or more shops (src/sync/ownerShops.js). Each row: name, town and "{n} sales not sent" when sales wait
// on this phone for that shop. The open shop is selected (green tint, radio). A row switches to that
// shop (PosApp asks first when something here is not saved); + Add another shop opens 86.
// A parked shop (owner only, src/sync/ownerShops.js) has the grey tag "On this phone only" and its own
// name, else "Shop on this phone"; opening it is the owner-only open (src/sync/shopSwitch.js).

function ShopRow({ shop, selected, onChoose }) {
  const unsent = shop.unsentSales === 1 ? t("shops.notSentOne") : shop.unsentSales > 1 ? t("shops.notSent", { count: shop.unsentSales }) : "";
  const details = [shop.town, unsent].filter(Boolean);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-shop-row={shop.id}
      onClick={() => onChoose(shop.id)}
      className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 ${selected ? "border-emerald-900 bg-emerald-50" : "border-slate-300 bg-white"}`}
    >
      <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-emerald-900" : "border-slate-500"}`}>
        {selected && <span className="h-3 w-3 rounded-full bg-emerald-900" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[19px] font-button text-slate-900">{shop.name || (shop.parked ? t("shops.shopOnThisPhone") : t("app.defaultShopName"))}</span>
        {details.map((line) => <span key={line} className="block text-[15px] font-body text-[#475569]">{line}</span>)}
      </span>
      {/* Parked shops only (5 Dec 2026): small grey tag at the right. */}
      {shop.parked && <span data-parked-tag="" className="shrink-0"><PosStatusTag large>{t("shops.onThisPhoneOnly")}</PosStatusTag></span>}
    </button>
  );
}

export default function ShopSwitcher({ shops, currentId, onChoose, onAdd, onClose }) {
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
    <div data-shop-switcher="" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="shop-switcher-title" className="min-w-0 flex-1 text-[22px] font-title text-slate-950">{t("shops.title")}</h2>
        <button ref={closeRef} type="button" onClick={onClose} aria-label={t("shops.close")} className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 border-slate-900 bg-white text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800">
          <X size={24} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <div role="radiogroup" aria-labelledby="shop-switcher-title" className="flex flex-col gap-2">
        {shops.map((shop) => <ShopRow key={shop.id} shop={shop} selected={shop.id === currentId} onChoose={onChoose} />)}
      </div>
      {onAdd && <AddButton data-add-shop="" onClick={onAdd}>{t("shops.addAnother")}</AddButton>}
    </div>
  );

  if (wide) {
    return <WideDialog labelledBy="shop-switcher-title" onClose={onClose}>{body}</WideDialog>;
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" data-shop-sheet="">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby="shop-switcher-title" className="safe-bottom relative w-full max-w-md rounded-t-[24px] bg-white p-5 shadow-2xl">
        {body}
      </section>
    </div>
  );
}
