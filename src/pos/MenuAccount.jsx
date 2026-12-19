import { useSyncExternalStore } from "react";
import { LogIn, LogOut, Users } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useIsOwner } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { useSellerList } from "./sellingAsHooks.js";

// The person the phone is signed in as: as on Settings, an owner without a kept name is known by the number, a
// salesperson by the role alone ("" then). "" when nobody is signed in. Used by the account button and sheet.
// locked: never the number (rules_global.owner_lock point 4).
export function accountName(auth, owner, locked) {
  if (auth.state !== "signedIn") return "";
  return displayName(auth.name ?? "") || (owner && !locked && auth.phone ? formatPhoneForDisplay(auth.phone) : "");
}

// Wiring 23 "Account block in the Menu" (7 Dec 2026): at the bottom of the drawer, the sidebar and the
// rail. Signed in: the name, the role in grey and Sign out (which asks first, SignOutDialog). Nobody
// signed in: Sign in (74). It names the account signed in on the phone. On the rail the words are the
// button's accessible name and the name and role are for screen readers only.
// Shared phone: no Sign out here (it would end the session for every seller; Settings keeps it). The
// block names the phone's account and says where Sign out is. The rail shows an icon with the name,
// cut to its width; the two lines are for screen readers and the title.
// Locked (rules_global.owner_lock point 4): no Sign out, which would not unlock the phone.
export default function MenuAccount({ rail = false, onSignOut, onSignIn }) {
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const owner = useIsOwner();
  const locked = useIsLocked();
  const { shared } = useSellerList();
  const signedIn = auth.state === "signedIn";
  const name = accountName(auth, owner, locked);
  const label = signedIn ? t("settings.signOut") : t("auth.signIn");
  const Icon = signedIn ? LogOut : LogIn;
  if (signedIn && shared) {
    const words = [name, t("staff.sharedPhoneName"), t("menu.signOutInSettings")].filter(Boolean);
    return (
      <div data-menu-account="" data-menu-account-shared="" title={rail ? words.join(" · ") : undefined} className={`flex shrink-0 flex-col border-t-2 border-slate-200 pt-2 ${rail ? "w-14 items-center gap-1" : "min-w-0 px-4"}`}>
        {rail && <Users size={26} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-emerald-900" />}
        {name && <p data-menu-account-name="" className={`truncate font-name text-[#0F172A] ${rail ? "w-full text-center text-[15px]" : "text-[17px]"}`}>{name}</p>}
        <p data-menu-account-note="" className={rail ? "sr-only" : "text-[15px] font-body text-[#475569]"}>{t("staff.sharedPhoneName")}</p>
        <p data-menu-account-note="" className={rail ? "sr-only" : "text-[15px] font-body text-[#475569]"}>{t("menu.signOutInSettings")}</p>
      </div>
    );
  }
  return (
    <div data-menu-account="" className={rail && signedIn && locked ? "sr-only" : `flex shrink-0 flex-col gap-1 border-t-2 border-slate-200 pt-2 ${rail ? "w-full items-center" : ""}`}>
      {signedIn && (
        <p className={rail ? "sr-only" : "min-w-0 px-4"}>
          {name && <span data-menu-account-name="" className="block truncate text-[17px] font-name text-[#0F172A]">{name}</span>}
          <span data-menu-account-role="" className="block text-[15px] font-body text-[#475569]">{owner ? t("menu.roleOwner") : t("menu.roleSalesperson")}</span>
        </p>
      )}
      {!(signedIn && locked) && <button
        type="button"
        data-menu-account-action={signedIn ? "sign-out" : "sign-in"}
        aria-haspopup={signedIn ? "dialog" : undefined}
        aria-label={rail ? label : undefined}
        title={rail ? label : undefined}
        onClick={signedIn ? onSignOut : onSignIn}
        className={`flex min-h-12 items-center gap-3.5 rounded-[14px] text-[18px] font-button text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-800 ${rail ? "w-12 justify-center" : "w-full px-4 text-left"}`}
      >
        <Icon size={26} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-emerald-900" />
        {!rail && <span className="min-w-0">{label}</span>}
      </button>}
    </div>
  );
}
