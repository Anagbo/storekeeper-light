import { useRef, useState } from "react";
import { createId } from "../lib/ids.js";
import { authErrorKind, getAuthState } from "../sync/auth.js";
import { useOwnerShops } from "../sync/ownerShops.js";
import { planRefusalOf } from "../sync/planRefusal.js";
import { limit } from "../sync/role.js";
import { addShopAndOpen } from "../sync/shopSwitch.js";
import { AuthErrorLine, AuthTextField } from "./AuthForm.jsx";
import { useBackBlock } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import PlanLimitNotice, { PLAN_LIMIT_NOTICE_ID } from "./PlanLimitNotice.jsx";
import { PosBackButton, PosPage, PosPrimaryButton } from "./PosComponents.jsx";
import { SOFT_TILE } from "./softTile.js";
import { planLimitLine, planRefusalLine } from "./staff.js";
import { ServerUnreachable, StaffLine } from "./StaffScreens.jsx";
import { useOnline } from "./useOnline.js";

// Wiring 86 Add a shop (approved 2 Dec 2026). Owner only (ownerRoutes.js). Shop name (required), Town
// (optional, kept on this phone), the soft grey note, Add shop (disabled until a name is typed, and
// offline). The server's reply already covers the new shop; it opens empty on Home (shopSwitch.js).
// Offline: "Connect to the internet to add a shop." One plan covers all of an owner's shops.

function failureOf(error) {
  const kind = authErrorKind(error);
  if (kind === "offline" || kind === "noServer") return "offline";
  if (kind === "signedOut" || kind === "unauthorized") return "signIn";
  // The plan's refusals (not_in_plan, limit_reached with max_shops) have their own line.
  if (planRefusalOf(error)) return "plan";
  return "failed";
}

export default function AddShop({ onBack, addAndOpen = addShopAndOpen }) {
  const online = useOnline();
  const wide = useLayoutContext().mode !== "phone";
  const [name, setName] = useState("");
  const [town, setTown] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [failure, setFailure] = useState(null);
  const [planLine, setPlanLine] = useState("");
  // One id for this screen: Add shop pressed again after a failure adds the same shop.
  const shopIdRef = useRef(null);
  shopIdRef.current ??= createId();
  useBackBlock(busy);
  const signedIn = getAuthState().state === "signedIn";
  const ready = name.trim() !== "";
  // The plan limit notice: the plan is known to be full (parked shops are not on the server), or the
  // server just said so (limit_reached). Not while adding: the new shop is listed before the app leaves.
  const { shops } = useOwnerShops();
  const max = limit("max_shops");
  const count = shops.filter((shop) => !shop.parked && shop.id !== shopIdRef.current).length;
  const reached = failure === "limit" || (!busy && max !== null && count >= max);

  async function submit(event) {
    event.preventDefault();
    if (!ready || !online || !signedIn || reached || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      // On success the app remounts on Home in the new shop; this screen is gone.
      await addAndOpen({ shopId: shopIdRef.current, name: name.trim(), town: town.trim() });
    } catch (error) {
      console.warn("Could not add the shop.", error?.message);
      const kind = failureOf(error);
      setPlanLine(kind === "plan" ? await planRefusalLine(error, "max_shops") : "");
      setFailure(planRefusalOf(error) === "limitReached" ? "limit" : kind);
      busyRef.current = false;
      setBusy(false);
    }
  }

  const offline = !online;
  const unreachable = online && failure === "offline";
  return (
    <PosPage className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <PosBackButton onClick={onBack} disabled={busy} />
        <h1 className="min-w-0 text-2xl font-title leading-tight text-[#0F172A]">{t("shops.addTitle")}</h1>
      </div>
      {reached && <PlanLimitNotice line={failure === "limit" ? planLine : planLimitLine("max_shops", max)} />}
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
        <fieldset data-plan-fields="" disabled={reached} className={`flex min-w-0 flex-col gap-4${reached ? " opacity-50" : ""}`}>
          <AuthTextField label={t("shops.name")} value={name} onChange={setName} fieldType="shopName" inputProps={{ maxLength: 100, placeholderException: "addShopName" }} />
          <AuthTextField label={t("shops.town")} value={town} onChange={setTown} fieldType="freeText" inputProps={{ maxLength: 100, hint: "town" }} />
        </fieldset>
        <p data-add-shop-note="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{t("shops.addNote")}</p>
        {offline && <StaffLine>{t("shops.addOffline")}</StaffLine>}
        {unreachable && <ServerUnreachable />}
        {!offline && !unreachable &&(!signedIn || failure === "signIn") && <StaffLine>{t("shops.addSignIn")}</StaffLine>}
        {failure === "failed" && <AuthErrorLine id="add-shop-failed">{t("shops.addFailed")}</AuthErrorLine>}
        {failure === "plan" && planLine && <StaffLine>{planLine}</StaffLine>}
        <PosPrimaryButton type="submit" data-add-shop-submit="" disabled={!ready || !online || !signedIn || busy || reached} aria-describedby={reached ? PLAN_LIMIT_NOTICE_ID : undefined} className={wide ? "max-w-[240px] self-end" : ""}>
          {busy ? t("shops.adding") : t("shops.addButton")}
        </PosPrimaryButton>
      </form>
    </PosPage>
  );
}
