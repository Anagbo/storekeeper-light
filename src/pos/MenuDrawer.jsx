import { useEffect, useRef } from "react";
import { BarChart3, Home as HomeIcon, List, Package, Settings, X } from "lucide-react";
import { formatWeekdayDate } from "../lib/formatDate.js";
import { posText as t } from "./i18n.js";
import { rowsFor } from "./ownerRoutes.js";
import { getAuthState } from "../sync/auth.js";
import { displayName } from "../lib/displayName.js";
import { useCan, useCanCheck, useIsOwner } from "../sync/role.js";
import { ShopChevron } from "./PosComponents.jsx";
import MenuAccount from "./MenuAccount.jsx";

// Wiring 23 (14 Nov 2026): the Menu is a drawer over the current page, never a page of its own.
// Opening it adds nothing to the in-app history and keeps every draft; the page behind is untouched.
// Close (X), a tap on the dimmed page, Escape and the phone's Back close it (PosApp registers Back).
// Choosing a row closes it and goes to that screen; Back from there returns to the page it was opened on.
export const MENU_ROWS = Object.freeze([
  { route: "Home", label: "nav.home", detail: "", icon: HomeIcon },
  { route: "TodaysTransactions", label: "menu.transactions", detail: "menu.transactionsDetail", salespersonDetail: "menu.transactionsDetailSalesperson", icon: List },
  { route: "MyMoney", label: "menu.myMoney", detail: "menu.myMoneyDetail", icon: BarChart3 },
  { route: "MyItems", label: "menu.items", detail: "menu.itemsDetail", icon: Package },
  { route: "SettingsProfitTools", label: "menu.settings", detail: "", icon: Settings, divider: true }
]);

// The buttons Tab moves between inside the drawer (the focus stays in it).
function focusables(root) {
  return root ? [...root.querySelectorAll("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")] : [];
}

// onOpenShops (wiring 85, an owner with two or more shops only): the shop block opens Your shops.
// Everyone else sees the plain block, with no chevron.
// covered: Your shops or the sign-out question is open over the drawer, which then leaves Escape and Tab to it.
export default function MenuDrawer({ current, shopName, shopTown = "", onOpenShops = null, covered = false, onClose, onChoose, onSignOut, now = Date.now() }) {
  const allowed = useCanCheck();
  // Without the spent figures, Today's transactions says so in its line.
  const seesSpent = useCan("view_today_spent");
  const owner = useIsOwner();
  const sellerName = owner ? "" : displayName(getAuthState().name ?? "");
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const coveredRef = useRef(covered);
  coveredRef.current = covered;

  // Focus moves into the drawer; Escape closes it; Tab and Shift+Tab stay inside it.
  useEffect(() => {
    closeRef.current?.focus?.();
    if (typeof document === "undefined") return undefined;
    function onKeyDown(event) {
      if (coveredRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(panelRef.current);
      if (!items.length) return;
      const first = items[0];
      const last = items.at(-1);
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="fixed inset-0 z-40" data-menu-drawer="">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("app.menu")}
        className="pos-drawer absolute inset-y-0 left-0 flex w-[320px] max-w-[86%] flex-col bg-white text-slate-900"
        style={{ boxShadow: "6px 0 24px rgba(15, 23, 42, 0.35)" }}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-300 py-3.5 pl-4 pr-3 pt-[max(0.875rem,env(safe-area-inset-top))]">
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-900 text-white">
            <HomeIcon size={28} strokeWidth={2.2} />
          </span>
          {onOpenShops ? (
            // Wiring 85: an owner with two or more shops opens Your shops from here (name, town, chevron).
            <button type="button" data-menu-shop-block="" onClick={onOpenShops} aria-haspopup="dialog" aria-label={t("shops.open", { name: shopName })} className="flex min-h-12 min-w-0 flex-1 items-center gap-1.5 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[19px] font-button">{shopName}</span>
                <span className="block truncate text-[15px] text-slate-800">{shopTown || formatWeekdayDate(now)}</span>
              </span>
              <ShopChevron />
            </button>
          ) : (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[19px] font-button">{shopName}</span>
              {/* L236b: a salesperson sees whose Menu it is (the name the session brought), no date. */}
              {owner
                ? <span className="block text-[15px] text-slate-800">{formatWeekdayDate(now)}</span>
                : sellerName && <span data-menu-person="" className="block truncate text-[15px] text-slate-800">{sellerName}</span>}
            </span>
          )}
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t("nav.menuClose")} className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 border-slate-900 bg-white text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800">
            <X size={24} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label={t("app.menu")} className="flex-1 overflow-y-auto py-2">
          {rowsFor(MENU_ROWS, allowed).map(({ route, label, detail: ownerDetail, salespersonDetail, icon: Icon, divider }) => {
            const active = route === current;
            const detail = (!seesSpent && salespersonDetail) || ownerDetail;
            return (
              <div key={route}>
                {divider && <div aria-hidden="true" className="mx-4 my-2 h-px bg-slate-300" />}
                <button
                  type="button"
                  onClick={() => onChoose(route)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[60px] w-full items-center gap-3.5 border-l-[5px] py-2 pl-[11px] pr-4 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-800 ${active ? "border-emerald-900 bg-emerald-100 text-emerald-900" : "border-transparent bg-white text-slate-900"}`}
                >
                  <Icon size={26} strokeWidth={2.2} className="shrink-0 text-emerald-900" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[19px] font-button leading-tight">{t(label)}</span>
                    {detail && <span className="mt-px block text-[15px] font-body text-slate-800">{t(detail)}</span>}
                  </span>
                </button>
              </div>
            );
          })}
        </nav>
        <div className="px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <MenuAccount onSignOut={onSignOut} onSignIn={() => onChoose("SignIn")} />
        </div>
      </aside>
    </div>
  );
}
