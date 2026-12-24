// The first-run setup: 21 How do you want to sell?, 35 What do you sell? and More categories. Loaded when they are opened
// (lazyScreens.jsx, with the starter item names they show). 37 and 38, which Sell itself uses, are in SetupScreens.jsx.
import { useEffect, useState } from "react";
import { Calculator, Check, List, Search } from "lucide-react";
import { getPreference, saveSellMode } from "../db/preferences.js";
import { getMoreCategoryGroups, getPopularCategories, isSomethingElseOnly, searchStarterCategories, shouldGroupStarterList, STARTER_CATEGORIES } from "../db/starterItems.js";
import { SECONDARY_TINT } from "./softTile.js";
import { SearchInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { ChoiceChip, LeaveButton, TickBadge, PosActionBar, PosPage, PosPrimaryButton, PosSecondaryButton, PosPinnedBar, BOTTOM_ROW_PAGE, WIDE_LIST_PANEL_PX, useTaskColumn } from "./PosComponents.jsx";
import { useLayoutContext } from "./layout.js";
import { ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { useBackBlock } from "./browserBack.js";

// Soft look run 3 (rules_global.visual_system points 2 and 3): a sell-mode tile is the tint at rest; chosen it
// keeps its green fill with the 2px dark-green border and a tick. A 2px frame and 1px more padding keep the inside
// where it was with the old 3px border. The tick is in the corner, so the words never wrap anew (sweep_30b point 3).
const MODE_TICK = "absolute right-2 top-2";
const MODE_TILE = "relative flex min-h-[110px] shrink-0 items-center gap-4 rounded-[22px] border-2 px-[17px] py-[13px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring";
// The chosen 2px line: the 1px border plus 1px inside it, so the words stay where they are.
const MODE_CHOSEN = "border! border-primary bg-light-strong inset-ring-1 inset-ring-primary";
const MODE_REST = `border-transparent ${SECONDARY_TINT}`;

export function HowDoYouWantToSell({ onNavigate, onCompleteSetup }) {
  const taskColumn = useTaskColumn();
  const [sellMode, setSellMode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPreference("sellMode", "numbers")
      .then((savedMode) => {
        if (savedMode !== "numbers" && savedMode !== "items") {
          throw new TypeError("The saved sell mode is invalid.");
        }
        if (active) setSellMode(savedMode);
      })
      .catch((loadError) => {
        console.error("Could not load the saved sell mode.", loadError);
        if (active) setError(t("setup.loadFailed"));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function continueSetup() {
    if (saving || loading || !sellMode) return;
    setSaving(true);
    setError("");
    try {
      await saveSellMode(sellMode);
      if (sellMode === "items") onNavigate("WhatDoYouSell");
      else await onCompleteSetup();
    } catch (saveError) {
      console.error("Could not save the selected sell mode.", saveError);
      setError(t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const body = (
    <>
      <ScreenHeader title={t("setup.sellTitle")} />
      <button
        type="button"
        aria-pressed={sellMode === "numbers"}
        disabled={saving || loading || Boolean(error)}
        onClick={() => setSellMode("numbers")}
        className={`${MODE_TILE} ${sellMode === "numbers" ? MODE_CHOSEN : MODE_REST}`}
      >
        <Calculator size={36} className="shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <strong className="block text-[22px] font-button">{t("setup.amountMode")}</strong>
          <span className="text-[17px] text-slate-800">{t("setup.amountModeHint")}</span>
        </span>
        {sellMode === "numbers" && <TickBadge data-mode-tick="" className={MODE_TICK} />}
      </button>
      <button
        type="button"
        aria-pressed={sellMode === "items"}
        disabled={saving || loading || Boolean(error)}
        onClick={() => setSellMode("items")}
        className={`${MODE_TILE} ${sellMode === "items" ? MODE_CHOSEN : MODE_REST}`}
      >
        <List size={36} className="shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <strong className="block text-[22px] font-button">{t("setup.itemsMode")}</strong>
          <span className="text-[17px] text-slate-800">{t("setup.itemsModeHint")}</span>
        </span>
        {sellMode === "items" && <TickBadge data-mode-tick="" className={MODE_TICK} />}
      </button>
      <p className="text-[17px] text-slate-800">{t("setup.laterHint")}</p>
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {loading && <p role="status">{t("app.loadingScreen")}</p>}
      {/* Wiring 21 (30 Nov 2026), B1 fresh phone (5 Dec 2026): an outlined button under Continue (on wide at its
          left, in the action bar), so a salesperson an owner added finds Sign in at once, with one grey line
          under it. 21 shows only on first run with the local shop untouched; after a sign-in that shop is
          replaced by the server shop. */}
      <PosActionBar
        secondary={(
          <PosSecondaryButton type="button" data-setup-sign-in="" aria-describedby="setup-sign-in-helper" disabled={saving} onClick={() => onNavigate("SignIn")} className="w-full shrink-0">
            {/* A non-breaking space before the last word: "in" never wraps onto a line by itself. */}
            {t("setup.alreadyUseSignIn").replace(/ (?=\S+$)/, "\u00a0")}
          </PosSecondaryButton>
        )}
        reason={<p id="setup-sign-in-helper" data-setup-sign-in-helper="" className="text-center text-helper font-body text-[#475569]">{t("setup.addedByOwnerHelper")}</p>}
      >
        <PosPrimaryButton type="button" disabled={saving || loading || !sellMode || Boolean(error)} onClick={() => void continueSetup()} className="mt-auto h-[68px] rounded-[20px] text-2xl">
          {saving ? t("sell.saving") : t("setup.continue")}
        </PosPrimaryButton>
      </PosActionBar>
    </>
  );
  // Wide: the task column's panel (rules_global.wide_v2 D). The phone keeps its own narrow page.
  if (taskColumn) return <PosPage className="flex flex-col gap-4">{body}</PosPage>;
  return <main className="mx-auto flex flex-[1_0_auto] w-full max-w-[28rem] flex-col gap-3 px-5 py-4">{body}</main>;
}

function CategoryTile({ category, checked, disabled, onToggle }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onToggle(category.id)}
      className={`flex min-h-[76px] items-center gap-2 rounded-2xl border-2 px-[13px] text-left text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${checked ? MODE_CHOSEN : MODE_REST}`}
    >
      <span data-tick-box="" className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 ${checked ? "border-primary bg-primary text-on-primary" : "border-slate-500"}`}>
        {checked && <Check size={19} aria-hidden="true" />}
      </span>
      {category.name}
    </button>
  );
}

function toggleId(ids, id) {
  return ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id];
}

export function WhatDoYouSell({ selected, onSelectedChange, onBack, onNavigate, onCompleteSetup }) {
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  useBackBlock(saving);
  const [error, setError] = useState("");
  const searchText = query.trim();
  const found = searchText ? searchStarterCategories(searchText) : [];

  async function skipSetup() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onCompleteSetup();
    } catch (saveError) {
      console.error("Could not finish POS setup.", saveError);
      setError(t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const toggleCategory = (id) => onSelectedChange(toggleId(selected, id));
  const tile = (category) => (
    <CategoryTile key={category.id} category={category} checked={selected.includes(category.id)} disabled={saving} onToggle={toggleCategory} />
  );

  function continueToItems() {
    if (isSomethingElseOnly(selected)) onNavigate("NewItem", { setupFlow: true });
    else onNavigate(shouldGroupStarterList(selected) ? "YourStarterListGrouped" : "YourStarterList", { setupFlow: true, starterCategories: [...selected] });
  }

  // rules_global.button_system.leave: Skip for now is the grey leave look, after Continue (sweep_30b point 44).
  const taskColumn = useTaskColumn();
  // sweep_30b point 51: one tile per row on a narrow phone (two need 180px each), so no name is on three lines.
  const tiles = `grid gap-2 ${taskColumn ? "grid-cols-2" : "grid-cols-[repeat(auto-fill,minmax(180px,1fr))]"}`;
  const skipButton = <LeaveButton disabled={saving} onClick={() => void skipSetup()}>{t("setup.skip")}</LeaveButton>;
  const continueButton = <PosPrimaryButton type="button" disabled={saving || selected.length === 0} onClick={continueToItems}>{t("setup.continueItems")}</PosPrimaryButton>;
  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={t("setup.itemsTitle")} onBack={onBack} />
      <label className="flex min-h-14 items-center gap-2 rounded-2xl border border-slate-500 px-3">
        <Search size={24} aria-hidden="true" />
        <span className="sr-only">{t("setup.findBusiness")}</span>
        <SearchInput thing="business" value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-lg font-input outline-none" />
      </label>
      <p className="text-helper text-slate-700">{t("setup.itemsHint")}</p>
      {searchText ? (
        found.length
          ? <div data-category-tiles="" className={tiles}>{found.map(tile)}</div>
          : <p className="rounded-xl border-2 border-edge-mid bg-white p-4 font-body">{t("setup.noCategoryMatch")}</p>
      ) : (
        <>
          <div data-category-tiles="" className={tiles}>{getPopularCategories().map(tile)}</div>
          <PosActionBar pane={Boolean(taskColumn)}><PosSecondaryButton type="button" disabled={saving} onClick={() => onNavigate("MoreCategories")}>{t("setup.moreCategoriesLink")}</PosSecondaryButton></PosActionBar>
          {/* Wide: the size of the tiles above it, never as wide as the panel. */}
          {taskColumn ? <div className="grid grid-cols-2 gap-2">{tile(STARTER_CATEGORIES.at(-1))}</div> : tile(STARTER_CATEGORIES.at(-1))}
        </>
      )}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{error}</p>}
      {taskColumn ? <PosActionBar secondary={skipButton}>{continueButton}</PosActionBar> : (
        <div className="mt-auto grid grid-cols-2 gap-2">
          {continueButton}
          {skipButton}
        </div>
      )}
    </PosPage>
  );
}

export function MoreCategories({ selected, onSelectedChange, onBack, onDone }) {
  // sweep_30b point U25: Back is at the top, as on the other set-up pages; on the phone Done stays pinned at the bottom.
  const { wide } = useLayoutContext();
  const doneButton = <PosPrimaryButton type="button" onClick={onDone} className={wide ? "" : "h-14 min-h-0"}>{t("setup.done")}</PosPrimaryButton>;
  return (
    <PosPage taskWidth={WIDE_LIST_PANEL_PX} className={`flex flex-col gap-3 ${wide ? "" : BOTTOM_ROW_PAGE}`}>
      <ScreenHeader title={t("setup.moreCategories")} onBack={onBack} />
      <p className="text-helper text-slate-700">{t("setup.tapAll")}</p>
      {getMoreCategoryGroups().map(({ group, categories }) => (
        <section key={group} aria-label={group} className="flex flex-col gap-2">
          <SectionHeading>{group}</SectionHeading>
          <div className="flex flex-wrap gap-2">
            {categories.map(({ id, name }) => {
              const checked = selected.includes(id);
              return (
                <ChoiceChip key={id} pill selected={checked} onClick={() => onSelectedChange(toggleId(selected, id))} className="px-4 text-[17px]">{name}</ChoiceChip>
              );
            })}
          </div>
        </section>
      ))}
      {wide ? <PosActionBar>{doneButton}</PosActionBar> : <PosPinnedBar className="pt-2">{doneButton}</PosPinnedBar>}
    </PosPage>
  );
}
