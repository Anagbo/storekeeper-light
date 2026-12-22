import { setShopLook } from "../db/shopLooks.js";
import { useCan, useIsOwner, usePlanAllows, usePlanAnswered } from "../sync/role.js";
import { PALETTES } from "../theme/palettes.js";
import { FieldHint } from "./AuthForm.jsx";
import { Dropdown } from "./Dropdown.jsx";
import { posText as t } from "./i18n.js";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { useShopPaletteKey } from "./ShopPalette.jsx";

const OPTIONS = Object.entries(PALETTES).map(([key, { primary, accent, light }]) => ({
  value: key, label: t(`palette.${key}`), swatch: [primary.primary, accent.accent, light.light]
}));

// rules_global.looks_setting on 47, in Preferences: the shop's palette, for the owner. The entry shown is the palette
// that is drawn (without the ?palette= preview), read from the shop record: a choice that is not saved leaves it
// as it was. Not drawn while the server never said what the plan allows; a plan without it: locked, with the words, and
// with My plan only while subscriptions are on.
export default function ColoursRow({ wide = false, subscriptionEnabled = false, onOpenPlan }) {
  const owner = useIsOwner();
  const answered = usePlanAnswered();
  const allowed = usePlanAllows("choose_palette");
  const mayChoose = useCan("choose_palette");
  const shown = useShopPaletteKey();
  if (!owner || !answered || (allowed && !mayChoose) || !shown) return null;
  function choose(key) {
    setShopLook("palette", key).catch((error) => console.error("Could not save the colours.", error));
  }
  return (
    <div data-colours-row="" className={`flex min-w-0 ${wide ? "flex-wrap items-start justify-between gap-x-3 gap-y-2 py-2" : "flex-col gap-1 px-4 py-3"}`}>
      <span id="settings-colours-label" className={`font-name ${wide ? "flex min-h-[52px] items-center text-[19px]" : "block text-lg"}`}>{t("settings.colours")}</span>
      <div className={`flex min-w-0 flex-col gap-2 ${wide ? "w-full max-w-[240px]" : ""}`}>
        <Dropdown name="palette" id="settings-colours" labelledBy="settings-colours-label" describedBy={allowed ? undefined : "settings-colours-why"} inline disabled={!allowed} options={OPTIONS} value={shown} onChoose={choose} />
        {!allowed && (
          <>
            <FieldHint id="settings-colours-why">{t("plan.notInPlan")}</FieldHint>
            {subscriptionEnabled && <PosSecondaryButton type="button" data-colours-plan="" onClick={onOpenPlan} className="w-full">{t("settings.myPlan")}</PosSecondaryButton>}
          </>
        )}
      </div>
    </div>
  );
}
