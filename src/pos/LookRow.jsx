import { setShopLook } from "../db/shopLooks.js";
import { useCan, useIsOwner, usePlanAllows, usePlanAnswered } from "../sync/role.js";
import { FieldHint } from "./AuthForm.jsx";
import { Dropdown } from "./Dropdown.jsx";
import { posText as t } from "./i18n.js";
import { PosSecondaryButton } from "./PosComponents.jsx";

// rules_global.looks_setting on 47, in Preferences: one of the shop's two looks, for the owner (ColoursRow,
// ExcelLookRow). shown: the look that is used, read from the shop record, null until that is read: a choice that is not
// saved leaves it as it was. Not drawn while the server never said what the plan allows; a plan without it: locked,
// with the words, and with My plan only while subscriptions are on.
// kind and capability: as in db/shopLooks.js. id: data-<id>-row, data-<id>-plan and settings-<id>. name: the Dropdown's.
// hint: the helper line under the label, one line at every width (rules_global.wide_v2, 23 Dec 2026).
export function LookRow({ kind, capability, id, name, label, hint, options, shown, wide = false, subscriptionEnabled = false, onOpenPlan }) {
  const owner = useIsOwner();
  const answered = usePlanAnswered();
  const allowed = usePlanAllows(capability);
  const mayChoose = useCan(capability);
  if (!owner || !answered || (allowed && !mayChoose) || !shown) return null;
  const field = `settings-${id}`;
  function choose(key) {
    setShopLook(kind, key).catch((error) => console.error("Could not save the look.", error));
  }
  return (
    <div {...{ [`data-${id}-row`]: "" }} className={`flex min-w-0 ${wide ? "flex-wrap items-start justify-between gap-x-3 gap-y-2 py-2" : "flex-col gap-1 px-4 py-3"}`}>
      {/* Wide: as tall as the button, both lines in the middle of it. */}
      <div className={`min-w-0 ${wide ? "flex min-h-[52px] flex-col justify-center" : ""}`}>
        <span id={`${field}-label`} className={`block font-name ${wide ? "text-[19px]" : "text-lg"}`}>{label}</span>
        <span id={`${field}-hint`} data-look-hint="" className="block text-helper font-body text-[#475569]">{hint}</span>
      </div>
      <div className={`flex min-w-0 flex-col gap-2 ${wide ? "w-[208px]" : ""}`}>
        <Dropdown name={name} id={field} labelledBy={`${field}-label`} describedBy={allowed ? `${field}-hint` : `${field}-hint ${field}-why`} inline disabled={!allowed} options={options} value={shown} onChoose={choose} />
        {!allowed && (
          <>
            <FieldHint id={`${field}-why`}>{t("plan.notInPlan")}</FieldHint>
            {subscriptionEnabled && <PosSecondaryButton type="button" {...{ [`data-${id}-plan`]: "" }} onClick={onOpenPlan} className="w-full">{t("settings.myPlan")}</PosSecondaryButton>}
          </>
        )}
      </div>
    </div>
  );
}
