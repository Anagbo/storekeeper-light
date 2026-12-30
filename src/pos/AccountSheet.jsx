import { useEffect, useRef, useSyncExternalStore } from "react";
import { List, Lock, LockOpen, LogIn, LogOut, Settings, TrendingUp, UserRound, Users } from "lucide-react";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";
import { posText as t } from "./startTexts.js";
import { rowsFor } from "./ownerRoutes.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { switchSeller } from "../sync/sellingAs.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useCanCheck, useIsOwner, useIsViewer } from "../sync/role.js";
import { ShopChevron } from "./PosComponents.jsx";
import { accountName, AccountRole } from "./MenuAccount.jsx";
import { useSellerList } from "./sellingAsHooks.js";
import { LOCK_ROWS } from "./useLockRow.js";

// layout_v2 point 4: the ACCOUNT SHEET replaces the Menu drawer (wiring 23). It opens over the current page from the
// account button in the header: no history entry, the sale draft kept, Back or the phone back button closes it
// (PosApp registers Back). Rows, each 56px or more and each only when can() allows, in this order: the person
// and the shop (Your shops for an owner with two or more shops), Settings, Switch (a shared phone only: the
// same as the Switch chip on 15), Lock or Unlock (rules_global.owner_lock), Sign out or Sign in (SignOutDialog as today). It never lists Home,
// Today's transactions, My money or Items: those are tabs, or live inside a tab.
// More details (rules_global.analysis_screens) lives inside no tab, so it has its row here, above Settings.
// ownerAlone: also hidden while somebody else is chosen on a shared phone. ownerDetail: the same for its line alone: the
// line of Settings names what only the owner finds there (rules_global.items_page point 8).
export const ACCOUNT_ROWS = Object.freeze([
  // Customers (design section 13) stands right after Items; Items is a tab here, so it is the first row.
  { route: "Customers", label: "customers.title", detail: "customers.menuDetail", icon: UserRound },
  { route: "MoreDetails", label: "details.title", detail: "details.menuDetail", icon: TrendingUp, ownerAlone: true },
  { route: "SettingsProfitTools", label: "menu.settings", detail: "menu.settingsDetail", ownerDetail: true, icon: Settings }
]);

// The Home of the owner who may only look has no way to it (rules_global.view_only_owner point 6).
const TODAY_ROW = Object.freeze({ route: "TodaysTransactions", label: "menu.transactions", icon: List });

const ROW = "flex min-h-14 w-full items-center gap-3.5 px-4 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring";

// The buttons Tab moves between inside the sheet (the focus stays in it).
function focusables(root) {
  return root ? [...root.querySelectorAll("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")] : [];
}

// onOpenShops (wiring 85, an owner with two or more shops only): the person and shop row opens Your shops.
// covered: Your shops or the sign-out question is open over the sheet, which then leaves Escape and Tab to it.
// ownerAlone: the person here is the account's own, nobody else is chosen on 87.
// lockRow ("lock", "unlock" or null, useLockRow.js): the owner lock's row, after Settings and before Sign out.
export default function AccountSheet({ current, shopName, ownerAlone = false, onOpenShops = null, covered = false, lockRow = null, onLock, onClose, onChoose, onSignOut }) {
  const LockIcon = lockRow === "unlock" ? LockOpen : Lock;
  const allowed = useCanCheck();
  const owner = useIsOwner();
  const viewer = useIsViewer();
  // manage_staff is the owner's alone, and a locked phone does not have it: its Settings has only the account rows.
  const ownersLine = ownerAlone && allowed("manage_staff");
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const { shared } = useSellerList();
  const signedIn = auth.state === "signedIn";
  const locked = useIsLocked();
  const name = accountName(auth, owner, locked);
  const role = signedIn ? <AccountRole owner={owner} locked={locked} /> : null;
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const coveredRef = useRef(covered);
  coveredRef.current = covered;

  // Focus moves into the sheet; Escape closes it; Tab and Shift+Tab stay inside it.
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

  const personAndShop = (
    <>
      <UserRound size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {(name || role) && <span data-account-person="" className="block truncate text-[19px] font-button leading-tight">{name || role}</span>}
        {name && role && <span data-account-role="" className="block text-helper font-body text-[#475569]">{role}</span>}
        <span data-account-shop="" className="block truncate text-[17px] font-name text-slate-900">{shopName}</span>
      </span>
    </>
  );
  const sharedNote = signedIn && shared;

  return (
    <div className="fixed inset-0 z-40" data-account-sheet="">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("app.menu")}
        className={`absolute inset-x-0 bottom-0 mx-auto flex max-h-[85%] w-full max-w-[480px] flex-col ${SHEET_EDGE} bg-white text-slate-900`}
        style={{ boxShadow: "0 -6px 24px rgba(15, 23, 42, 0.35)" }}
      >
        <SheetHandle />
        <SheetHeader title={t("app.menu")} onClose={onClose} closeLabel={t("nav.menuClose")} closeRef={closeRef} className="border-b border-edge pb-2 pl-4 pr-3 pt-3" />
        <nav aria-label={t("app.menu")} className="flex-1 overflow-y-auto py-1">
          {onOpenShops ? (
            // Wiring 85: an owner with two or more shops opens Your shops from here.
            <button type="button" data-account-row="shop" onClick={onOpenShops} aria-haspopup="dialog" aria-label={t("shops.open", { name: shopName })} className={ROW}>
              {personAndShop}
              <ShopChevron />
            </button>
          ) : (
            <div data-account-row="shop" className={ROW}>{personAndShop}</div>
          )}
          {rowsFor(viewer ? [TODAY_ROW, ...ACCOUNT_ROWS] : ACCOUNT_ROWS, allowed).filter((row) => ownerAlone || !row.ownerAlone).map(({ route, label, detail, ownerDetail, icon: Icon }) => (
            <button key={route} type="button" data-account-row={route} onClick={() => onChoose(route)} aria-current={route === current ? "page" : undefined} className={`${ROW} text-[19px] font-button`}>
              <Icon size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                {t(label)}
                {detail && (!ownerDetail || ownersLine) && <>{" "}<span data-account-detail="" className="block text-helper font-body leading-snug text-[#475569]">{t(detail)}</span></>}
              </span>
            </button>
          ))}
          {lockRow && (
            <button type="button" data-account-row={lockRow} aria-haspopup="dialog" onClick={onLock} className={`${ROW} text-[19px] font-button`}>
              <LockIcon size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                {t(LOCK_ROWS[lockRow].label)}
                {LOCK_ROWS[lockRow].detail && <>{" "}<span data-account-detail="" className="block text-helper font-body leading-snug text-[#475569]">{t(LOCK_ROWS[lockRow].detail)}</span></>}
              </span>
            </button>
          )}
          {shared && (
            <button type="button" data-account-row="switch" onClick={() => { onClose(); switchSeller(); }} className={`${ROW} text-[19px] font-button`}>
              <Users size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1">{t("sell.switchSeller")}</span>
            </button>
          )}
          {sharedNote ? (
            // A shared phone has no Sign out here (it would end the session for every seller; Settings keeps it).
            <p data-account-note="" className="px-4 py-2 text-helper font-body text-[#475569]">{t("menu.signOutInSettings")}</p>
          ) : signedIn && locked ? null : (
            // Locked: no Sign out, which would not unlock the phone (rules_global.owner_lock point 4).
            <button type="button" data-account-row={signedIn ? "sign-out" : "sign-in"} aria-haspopup={signedIn ? "dialog" : undefined} onClick={signedIn ? onSignOut : () => onChoose("SignIn")} className={`${ROW} text-[19px] font-button`}>
              {signedIn ? <LogOut size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" /> : <LogIn size={26} strokeWidth={2.2} className="shrink-0 text-primary" aria-hidden="true" />}
              <span className="min-w-0 flex-1">{signedIn ? t("settings.signOut") : t("auth.signIn")}</span>
            </button>
          )}
        </nav>
        <div aria-hidden="true" className="h-[max(0.5rem,env(safe-area-inset-bottom))] shrink-0" />
      </aside>
    </div>
  );
}
