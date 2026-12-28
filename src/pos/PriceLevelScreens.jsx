import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight } from "lucide-react";
import {
  activePriceLevelCount, archivePriceLevel, createPriceLevel, levelsActive, MAX_ACTIVE_PRICE_LEVELS, PRICE_LEVEL_NAME_MAX,
  priceLevelNameProblem, renamePriceLevel
} from "../db/priceLevels.js";
import { priceLevelName as levelLabel } from "./priceLevelName.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { TextInput } from "./fields.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import { AddButton, ChoiceChip, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { ScreenHeader, SheetHeader } from "./ScreenHeader.jsx";
import { SETTINGS_CARD } from "./SettingsPane.jsx";
import { DISABLED_LOOK } from "./softTile.js";
import WideDialog from "./WideDialog.jsx";

// Settings > Preferences > Prices (owner only): the shop's price levels. Phone: a list screen and a screen
// for one level. Wide: one large dialog with the list and the level side by side. As everywhere in Settings
// there is no leave question: Back, Escape or the X drop a typed name.

const NEW_LEVEL = "new";
// Every shop has a base level. A phone that has not pulled it yet (or never signed in) holds no record of
// it; the server makes the record, so it is only drawn here, never written.
const UNPULLED_BASE = Object.freeze({ id: "base", isBase: true, name: null });

function useLevels() {
  const active = useLiveQuery(() => levelsActive(), []);
  if (!active) return null;
  return active.some((level) => level.isBase === true) ? active : [UNPULLED_BASE, ...active];
}

function LevelList({ levels, selected, onSelect, onAdd }) {
  const full = activePriceLevelCount(levels) >= MAX_ACTIVE_PRICE_LEVELS;
  return (
    <div data-price-levels="" className="flex min-w-0 flex-col gap-3">
      <ul className={`divide-y divide-edge-soft overflow-hidden ${SETTINGS_CARD}`}>
        {levels.map((level) => (
          <li key={level.id}>
            <button type="button" data-price-level-row={level.id} aria-current={selected === level.id ? "true" : undefined} onClick={() => onSelect(level.id)}
              // The shared focus ring, drawn inside the row: the card would cut one drawn around it.
              className={`flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-3 text-left focus-visible:-outline-offset-3! ${selected === level.id ? "bg-light-row" : ""}`}>
              <span data-price-level-name="" className="min-w-0 flex-1 truncate text-lg font-name text-[#0F172A]">{levelLabel(level)}</span>
              <ChevronRight data-row-arrow="" size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
            </button>
          </li>
        ))}
      </ul>
      {/* As wide as the list above it. */}
      <div>
        <AddButton type="button" data-price-level-add="" disabled={full} aria-describedby={full ? "price-levels-limit" : undefined} onClick={onAdd}>{t("priceLevels.add")}</AddButton>
        {full && <p id="price-levels-limit" data-price-levels-limit="" className="mt-1 text-helper font-body text-[#475569]">{t("priceLevels.limit", { max: MAX_ACTIVE_PRICE_LEVELS })}</p>}
      </div>
    </div>
  );
}

// One level: its Name and Save, and Archive for a saved level that is not the base. level null: a new one.
// The base level's name cannot be edited and it has no Save: the server refuses a change to it.
// draft: the typed name, undefined while nothing was typed (the caller keeps it, or lets it go).
function LevelForm({ level, levels, draft, onDraft, onSaved, onArchived, wide = false }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useBackBlock(busy);
  const base = level?.isBase === true;
  const name = base ? levelLabel(level) : draft ?? level?.name ?? "";
  const baseName = t("priceLevels.retail");
  const problem = base ? null : priceLevelNameProblem(name, levels, { selfId: level?.id ?? null, baseName });
  const formErrors = useFormErrors([["name", problem === "required" ? t("priceLevels.nameRequired") : problem === "duplicate" ? t("priceLevels.duplicate") : ""]]);
  const errorId = "price-level-name-error";
  // Words offered for a new level, without those a level in use already has. Only the field is filled.
  const inputRef = useRef(null);
  const suggestions = level ? [] : [t("priceLevels.suggestWholesale"), t("priceLevels.suggestDistributor")]
    .filter((word) => priceLevelNameProblem(word, levels, { baseName }) !== "duplicate");

  function type(value) {
    onDraft(value);
    setFailed(false);
  }

  // failure: the i18n key of the line this action shows when it fails.
  async function run(work, done, failure) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      done(await work());
    } catch (error) {
      console.error("Could not change the price level.", error);
      setFailed(failure);
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (base || !formErrors.check()) return;
    void run(async () => {
      if (!level) return createPriceLevel(name, { baseName });
      await renamePriceLevel(level.id, name, { baseName });
      return level.id;
    }, onSaved, "priceLevels.saveFailed");
  }

  function archive() {
    formErrors.clear();
    void run(() => archivePriceLevel(level.id), onArchived, "priceLevels.archiveFailed");
  }

  // A press leaves the focus (and the phone keyboard) on Name; from the keyboard it goes back there. Wide: the
  // choice buttons of the customer form; they fill the field and are no toggles.
  const Suggestion = wide ? ChoiceChip : PosSecondaryButton;
  const suggestionLook = wide ? { className: "max-w-full break-words px-4 text-[17px]", "aria-pressed": undefined } : { className: "min-h-12! max-w-full" };
  const saveButton = !base && (
    <PosPrimaryButton type="submit" data-price-level-save="" disabled={busy} className={wide ? "min-h-12! min-w-40 max-w-44" : ""}>{t("items.save")}</PosPrimaryButton>
  );
  const archiveButton = level && !base && (
    <PosSecondaryButton type="button" data-price-level-archive="" disabled={busy} onClick={archive}
      className={wide ? "min-h-12! w-full min-w-40 max-w-44 border-2! text-[#0F172A]!" : "mt-6 w-full"}>{t("priceLevels.archive")}</PosSecondaryButton>
  );
  // The wide pane is packed tighter: its tallest form sets the dialog's height (PriceLevelsDialog).
  const linePad = wide ? "px-3 py-1" : "p-3";

  return (
    <form data-price-level-form="" onSubmit={submit} noValidate className={`flex min-w-0 flex-col ${wide ? "gap-2" : "gap-3"}`}>
      {/* The base level cannot be renamed: the same box, greyed, and a tap does not take the focus (no ring). */}
      <label className="block min-w-0">
        <span className="mb-1 block text-lg font-name">{t("priceLevels.name")}</span>
        <TextInput fieldType="freeText" placeholderException="priceLevelName" data-price-level-input="" maxLength={PRICE_LEVEL_NAME_MAX} value={name} readOnly={base} autoFocus={!level}
          ref={inputRef} onChange={(event) => type(event.target.value)} {...fieldErrorProps(Boolean(formErrors.message), errorId)}
          {...(base && { "aria-describedby": "price-level-base-line", onMouseDown: (event) => event.preventDefault() })}
          className={`h-14 w-full min-w-0 rounded-2xl border px-3 text-lg ${base ? `cursor-default ${DISABLED_LOOK} text-[#475569]!` : "border-slate-500"}`} />
      </label>
      {base && <p id="price-level-base-line" data-price-level-base-line="" className="-mt-1 text-helper font-body leading-snug text-[#475569]">{t("priceLevels.baseFixed")}</p>}
      {formErrors.message && <p id={errorId} role="alert" className={`rounded-xl border-2 border-status-red-900 bg-status-red-100 ${linePad} text-[17px] font-name text-status-red-950`}>{formErrors.message}</p>}
      {/* A failed save or Archive, drawn as the Signature amount sheet draws its own; each has its own words. */}
      {!formErrors.message && failed && <p data-price-level-save-failed="" role="alert" className={`rounded-xl bg-status-red-100 ${linePad} text-[17px] font-name text-status-red-950`}>{t(failed)}</p>}
      {suggestions.length > 0 && (
        <div data-price-level-suggestions="" className="flex min-w-0 flex-wrap gap-2">
          {suggestions.map((word) => (
            <Suggestion key={word} type="button" data-price-level-suggestion="" disabled={busy} {...suggestionLook}
              onMouseDown={(event) => event.preventDefault()} onClick={() => { type(word); inputRef.current?.focus?.(); }}>{word}</Suggestion>
          ))}
        </div>
      )}
      {wide ? !base && (
        // One actions row right under the fields: Archive at the left, Save at the right.
        <div data-price-level-actions="" className="flex items-center justify-between gap-3 border-t border-edge pt-2">
          {archiveButton || <span />}
          {saveButton}
        </div>
      ) : (
        <>
          {saveButton && <div>{saveButton}</div>}
          {archiveButton}
        </>
      )}
    </form>
  );
}

// Phone: the list of levels.
export function PriceLevels({ onBack, onNavigate }) {
  const levels = useLevels();
  return (
    <PosPage className="flex flex-col gap-3">
      <section aria-label={t("settings.prices")} className="flex min-w-0 flex-col gap-3">
        <ScreenHeader title={t("priceLevels.title")} onBack={onBack} />
        {levels && <LevelList levels={levels} onSelect={(levelId) => onNavigate("PriceLevel", { levelId })} onAdd={() => onNavigate("PriceLevel", {})} />}
      </section>
    </PosPage>
  );
}

// Phone: one level, or a new one (no levelId). An archived or unknown level is never drawn.
export function PriceLevel({ levelId, onBack }) {
  const levels = useLevels();
  const [draft, setDraft] = useState(undefined);
  const level = levelId ? levels?.find((entry) => entry.id === levelId) ?? null : null;
  const ready = Boolean(levels) && (!levelId || Boolean(level));
  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={!levelId ? t("priceLevels.add") : level ? levelLabel(level) : t("priceLevels.title")} onBack={onBack} />
      {ready && <LevelForm key={level?.id ?? NEW_LEVEL} level={level} levels={levels} draft={draft} onDraft={setDraft} onSaved={onBack} onArchived={onBack} />}
    </PosPage>
  );
}

// Wide: the list on the left, the chosen level on the right; the first one is chosen when it opens. What
// was typed for a row is kept while another row is chosen, and dropped when the dialog closes.
function PriceLevelsDialog({ onClose }) {
  const levels = useLevels();
  const [chosen, setChosen] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [focusRow, setFocusRow] = useState(false);
  const panesRef = useRef(null);
  useBackHandler(true, onClose);
  const selected = chosen === NEW_LEVEL ? NEW_LEVEL : levels?.find((entry) => entry.id === chosen)?.id ?? levels?.[0]?.id;
  const level = levels?.find((entry) => entry.id === selected) ?? null;
  const setDraft = (key, value) => setDrafts((all) => ({ ...all, [key]: value }));
  function done(next) {
    setDraft(selected, undefined);
    setChosen(next);
    setFocusRow(true);
  }
  // A new level or an archived one takes its form away: focus goes to the chosen row, so it stays inside.
  useEffect(() => {
    if (!focusRow || (chosen !== null && chosen !== selected)) return;
    panesRef.current?.querySelector?.(`[data-price-level-row="${selected}"]`)?.focus?.();
    setFocusRow(false);
  }, [focusRow, chosen, selected]);
  return (
    <WideDialog size="large" label={t("settings.prices")} onClose={onClose}>
      <SheetHeader title={t("priceLevels.title")} onClose={onClose} closeLabel={t("collect.close")} />
      {levels && (
        // As high as its content. 264px is the tallest right pane (a new level: suggestions, one error line, the
        // actions row), so choosing another level never moves the dialog. Only the screen's height limits it; then a
        // pane scrolls inside. The panes' own 4px keeps a focus ring from being cut.
        <div ref={panesRef} data-price-levels-panes="" className="-mx-1 mt-3 grid min-h-[264px] grid-cols-[minmax(0,2fr)_minmax(0,3fr)] grid-rows-[minmax(0,1fr)] gap-4">
          <div data-price-levels-list-pane="" className="min-h-0 overflow-y-auto p-1">
            <LevelList levels={levels} selected={selected} onSelect={setChosen} onAdd={() => setChosen(NEW_LEVEL)} />
          </div>
          <div data-price-levels-detail-pane="" className="min-h-0 overflow-y-auto p-1">
            <LevelForm wide key={selected} level={level} levels={levels} draft={drafts[selected]} onDraft={(value) => setDraft(selected, value)} onSaved={done} onArchived={() => done(null)} />
          </div>
        </div>
      )}
    </WideDialog>
  );
}

// The last row of Preferences. Phone: opens the list screen. Wide: opens the dialog over Settings.
export function PricesRow({ wide = false, onNavigate }) {
  const [open, setOpen] = useState(false);
  const rowRef = useRef(null);
  function close() {
    setOpen(false);
    rowRef.current?.focus?.();
  }
  return (
    <div data-prices-row="">
      <button ref={rowRef} type="button" aria-haspopup={wide ? "dialog" : undefined} onClick={() => (wide ? setOpen(true) : onNavigate?.("PriceLevels"))}
        className={`flex min-h-14 w-full min-w-0 items-center justify-between gap-x-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring ${wide ? "py-2" : "px-4 py-3"}`}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span data-row-name="" className={`break-words font-name ${wide ? "text-[19px]" : "text-lg"}`}>{t("settings.prices")}</span>
          <span data-row-hint="" className="break-words text-helper font-body leading-snug text-[#475569]">{t("settings.pricesHint")}</span>
        </span>
        <ChevronRight data-row-arrow="" size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
      </button>
      {wide && open && <PriceLevelsDialog onClose={close} />}
    </div>
  );
}
