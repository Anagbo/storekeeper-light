import { useSyncExternalStore } from "react";
import { Lock, LogIn, LogOut, Users } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useIsOwner, useIsViewer } from "../sync/role.js";
import { posText as t } from "./startTexts.js";
import { useSellerList } from "./sellingAsHooks.js";

// The person the phone is signed in as: as on Settings, an owner without a kept name is known by the number, a
// salesperson by the role alone ("" then). "" when nobody is signed in. Used by the account button and sheet.
// locked: never the number (rules_global.owner_lock point 4).
export function accountName(auth, owner, locked) {
  if (auth.state !== "signedIn") return "";
  return displayName(auth.name ?? "") || (owner && !locked && auth.phone ? formatPhoneForDisplay(auth.phone) : "");
}

// What the account button shows of it: the first name; a phone number stays whole.
export function accountFirstName(name) {
  return /^[+\d]/.test(name) ? name : name.split(/\s+/)[0];
}

// The sidebar's name: the first name is seen, a screen reader gets the full name (rules_global.items_page point 9).
function SideName({ name }) {
  const first = accountFirstName(name);
  return <>{first}{name.length > first.length && <span className="sr-only">{name.slice(first.length)}</span>}</>;
}

// The role line of the account sheet and of this block. On a locked phone the owner's role is the marker Locked with
// a lock (rules_global.owner_lock point 4). stacked: the rail, where the word is under the lock.
export function AccountRole({ owner, locked, stacked = false }) {
  const viewer = useIsViewer();
  if (viewer) return t("menu.roleViewer");
  if (!owner) return t("menu.roleSalesperson");
  if (!locked) return t("menu.roleOwner");
  return (
    <span data-locked-mark="" className={`inline-flex items-center text-[17px] font-name text-[#0F172A] ${stacked ? "flex-col gap-0.5" : "gap-1.5"}`}>
      <Lock size={stacked ? 22 : 18} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
      {t("ownerLock.locked")}
    </span>
  );
}

// Wiring 23 "Account block in the Menu" (7 Dec 2026): at the bottom of the drawer, the sidebar and the
// rail. Signed in: the name, the role in grey and Sign out (which asks first, SignOutDialog). Nobody
// signed in: Sign in (74). It names the account signed in on the phone. On the rail the words are the
// button's accessible name and the name and role are for screen readers only.
// Sidebar: one row, the name and role at the left (a long name wraps) and Sign out at the right (items_page point 9).
// Shared phone: no Sign out here (it would end the session for every seller; Settings keeps it). The
// block names the phone's account and says where Sign out is. The rail shows an icon with the name,
// cut to its width; the two lines are for screen readers and the title.
// Locked (rules_global.owner_lock point 4): no Sign out, which would not unlock the phone; the rail shows the marker
// Locked in its place.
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
      <div data-menu-account="" data-menu-account-shared="" title={rail ? words.join(" · ") : undefined} className={`flex shrink-0 flex-col border-t-2 border-edge-soft pt-1 leading-tight ${rail ? "w-14 items-center gap-1" : "min-w-0 px-4"}`}>
        {rail && <Users size={26} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-primary" />}
        {name && <p data-menu-account-name="" className={`font-name text-[#0F172A] text-[17px] ${rail ? "w-full truncate text-center" : "break-words"}`}><SideName name={name} /></p>}
        <p data-menu-account-note="" className={rail ? "sr-only" : "text-helper font-body text-[#475569]"}>{t("staff.sharedPhoneName")}</p>
        <p data-menu-account-note="" className={rail ? "sr-only" : "text-helper font-body text-[#475569]"}>{t("menu.signOutInSettings")}</p>
      </div>
    );
  }
  const railMark = rail && owner && locked;
  return (
    <div data-menu-account="" className={rail && signedIn && locked && !railMark ? "sr-only" : `flex shrink-0 border-t-2 border-edge-soft pt-1 ${rail ? "w-full flex-col items-center" : "items-center"}`}>
      {signedIn && (
        <p className={railMark ? "text-center" : rail ? "sr-only" : "min-w-0 flex-1 pl-4 pr-2 leading-tight"}>
          {name && <span data-menu-account-name="" className={railMark ? "sr-only" : "block break-words text-[17px] font-name text-[#0F172A]"}><SideName name={name} /></span>}
          <span data-menu-account-role="" className="block text-helper font-body text-[#475569]"><AccountRole owner={owner} locked={locked} stacked={rail} /></span>
        </p>
      )}
      {!(signedIn && locked) && <button
        type="button"
        data-menu-account-action={signedIn ? "sign-out" : "sign-in"}
        aria-haspopup={signedIn ? "dialog" : undefined}
        aria-label={rail ? label : undefined}
        title={rail ? label : undefined}
        onClick={signedIn ? onSignOut : onSignIn}
        className={`flex min-h-12 items-center gap-3 rounded-[14px] text-[17px] font-button text-slate-900 hover:bg-light-press focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring ${rail ? "w-12 justify-center" : signedIn ? "shrink-0 px-3 text-left" : "w-full px-4 text-left"}`}
      >
        <Icon size={26} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-primary" />
        {!rail && <span className="min-w-0">{label}</span>}
      </button>}
    </div>
  );
}
