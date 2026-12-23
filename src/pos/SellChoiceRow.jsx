import { useLiveQuery } from "dexie-react-hooks";
import { getPreference, saveSellMode } from "../db/preferences.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { ChoiceChip } from "./PosComponents.jsx";
import { sellOpensOnItems } from "./sellOpening.js";

const CHOICES = [["numbers", "setup.amountMode"], ["items", "setup.itemsMode"]];

// stored: what is saved, or null (a shop from before the choice). shown: the same, or with nothing saved what Sell really
// does (sellOpening.js decides). Showing it saves nothing.
async function readChoice() {
  const stored = await getPreference("sellMode");
  return { stored, shown: stored ?? (await sellOpensOnItems() ? "items" : "numbers") };
}

// 47 Settings, Preferences: the choice of screen 21, with its words, saved where 21 saves it (a field of the shop record).
// Read live and not drawn until it is known, so the other choice is never drawn as the chosen one. The setup card on Home
// reads the same field, so its rows follow.
export default function SellChoiceRow({ wide = false, onError }) {
  const allowed = useCan("change_shop_settings");
  const choice = useLiveQuery(readChoice, []);
  if (!allowed || !choice) return null;
  const { stored, shown } = choice;
  // With nothing saved a tap on either saves it, on the one shown too.
  function choose(value) {
    onError("");
    if (value === stored) return;
    saveSellMode(value).catch((error) => {
      console.error("Could not save how the shop sells.", error);
      onError(t("settings.saveFailed"));
    });
  }
  // Phone: one under the other. Side by side at 340px the chosen one, with its tick, would wrap.
  return (
    <div data-sell-choice={shown}className={`flex min-w-0 ${wide ? "flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2" : "flex-col gap-2 px-4 py-3"}`}>
      <span id="settings-sell-choice-label" className={`font-name ${wide ? "text-[19px]" : "text-lg"}`}>{t("setup.sellTitle")}</span>
      <div role="group" aria-labelledby="settings-sell-choice-label" className={`grid gap-2 ${wide ? "w-full max-w-[320px] grid-cols-2" : ""}`}>
        {CHOICES.map(([value, words]) => (
          <ChoiceChip key={value} data-sell-choice-value={value} selected={shown === value} onClick={() => choose(value)} className="text-[17px]">{t(words)}</ChoiceChip>
        ))}
      </div>
    </div>
  );
}
