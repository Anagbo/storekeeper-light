import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CircleCheck, Download, Upload } from "lucide-react";
import { currentShopDatabase } from "../db/db.js";
import { getMeta } from "../db/meta.js";
import { currentShopCountry } from "../db/shopState.js";
import { formatDate } from "../lib/formatDate.js";
import { createId } from "../lib/ids.js";
import { askTwice, withLimit } from "../lib/loadingLimit.js";
import { useCan } from "../sync/role.js";
import { FILE_CODES, SAVE_CODES } from "../upload/codes.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { CountTiles } from "./CountTiles.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { useLeaveGuard } from "./leaveGuard.js";
import { LIST_STEP, LimitedList } from "./LimitedList.jsx";
import { BOTTOM_ROW_PAGE, PosCard, PosPage, PosPinnedBar, PosPrimaryButton, PosSecondaryButton, PosStatusTag } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { StripCard, StripTable } from "./Strips.jsx";
import TickBox from "./TickBox.jsx";
import { downloadExample, downloadLeftOut } from "./uploadDownloads.js";
import { countToSave, downloadReasons, firstTicks, GROUPS, hasBox, keptTicks, rowsLeftOut, rowsOfTile, tickedChanges, TILES, untickedRows, uploadView, valuesLine, withAllChanges } from "./uploadRows.js";
import { FILE_WORDS, SAVE_NOTE_WORDS, SAVE_WORDS } from "./uploadWords.js";

// Wiring 95 Upload items (rules_global.upload_items): one screen, three steps. CHOOSE the file, CHECK its rows, SAVED.
// Nothing is kept: a file is chosen again after a reload. The reading and the saving are src/upload.
const KIND = "items";
const loadReader = () => withLimit(askTwice(() => import("../upload/readUpload.js")));
const loadSaver = () => withLimit(askTwice(() => import("../upload/saveUpload.js")));

// The file against the items of now; the save compares the shop again.
async function readAgainstItems(file) {
  const database = currentShopDatabase();
  const [{ readUpload }, items, { shopId }] = await Promise.all([loadReader(), database.products.toArray(), getMeta(database)]);
  return readUpload(file, { kind: KIND, items, shopId, country: currentShopCountry() });
}

const countWords = (name, n) => t(`upload.${name}${n === 1 ? "One" : "Many"}`, { n });
const saveWords = (problem) => (SAVE_WORDS[problem.code] ?? SAVE_WORDS[SAVE_CODES.failed])(problem);

// A wide button is 240px at most; on the phone it takes the width there is.
const buttonWidth = (wide) => (wide ? "w-60 max-w-full" : "w-full");
// Long words in 240px, with an icon.
const downloadButton = (wide) => `${buttonWidth(wide)} min-h-14! gap-1.5! whitespace-nowrap px-2! text-[17px]!`;

function Problem({ children, className = "" }) {
  return <p role="alert" data-upload-problem="" className={`rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950 ${className}`}>{children}</p>;
}

// One of the two numbered steps of CHOOSE.
function Step({ number, children }) {
  return (
    <div className="flex min-w-0 gap-2 not-first:mt-4 not-first:border-t not-first:border-edge not-first:pt-4">
      <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-light text-[17px] font-button text-on-light">{number}</span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">{children}</div>
    </div>
  );
}

function Choose({ wide, reading, refusal, onChoose }) {
  return (
    <>
      <PosCard data-upload-choose="" className={`mx-auto w-full max-w-[640px] ${wide ? "p-6!" : ""}`}>
        <Step number={1}>
          <div>
            <CardTitle as="h2">{t("upload.fillIn")}</CardTitle>
            <p className="text-[17px] font-body text-[#475569]">{t("upload.nameNeeded")}</p>
          </div>
          <PosSecondaryButton type="button" onClick={() => downloadExample(KIND)} className={downloadButton(wide)}>
            <Download size={22} aria-hidden="true" className="shrink-0" />{t("upload.downloadExample")}
          </PosSecondaryButton>
        </Step>
        <Step number={2}>
          <PosPrimaryButton type="button" disabled={reading} onClick={onChoose} className={wide ? "w-60! max-w-full" : ""}>
            <Upload size={22} aria-hidden="true" className="shrink-0" />{t("upload.chooseFile")}
          </PosPrimaryButton>
          {reading && <p role="status" className="text-[17px] font-body">{t("items.loading")}</p>}
          {!reading && refusal && <Problem className="w-full">{refusal}</Problem>}
        </Step>
      </PosCard>
      <p className="text-center text-balance text-[17px] font-body text-[#475569]">{t("upload.nothingSavedYet")}</p>
    </>
  );
}

// The line under a name. Left out: the first reason after the number of the row, the other ones for a screen reader.
// Changed: every change, as the one tick is for all of them.
function RowLine({ row, id, withValues }) {
  const { reasons } = row;
  if (row.group === "leftOut") {
    return (
      <span id={id} data-upload-reason="" className="text-status-red-900">
        {t("upload.row", { row: row.row, reason: reasons[0] })}
        {reasons.length > 1 && <span className="sr-only">. {reasons.slice(1).join(". ")}</span>}
      </span>
    );
  }
  if (reasons.length) return <span id={id} data-upload-reason="">{reasons.join(" · ")}</span>;
  return withValues ? <span data-upload-values="" className="text-[#0F172A]">{valuesLine(row)}</span> : null;
}

// How many rows fill the page above the pinned buttons on wide; 5 on the phone, as every list.
const ROW_PX = 56;
function useRowsInView(wide) {
  const [box, setBox] = useState(null);
  const [rows, setRows] = useState(LIST_STEP);
  useLayoutEffect(() => {
    const area = box?.closest("[data-page-area]");
    if (!wide || !area || typeof ResizeObserver !== "function") return undefined;
    const read = () => {
      const top = box.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop;
      const bar = area.querySelector("[data-pinned-bar]")?.offsetHeight ?? 0;
      setRows(Math.max(LIST_STEP, Math.ceil((area.clientHeight - top - bar) / ROW_PX)));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(area);
    return () => observer.disconnect();
  }, [box, wide]);
  return [setBox, wide ? rows : LIST_STEP];
}

function CheckList({ view, listKey, mayCost, ticks, locked, onTick, onTickAll, table, wide }) {
  const [tile, setTile] = useState("all");
  const [boxRef, first] = useRowsInView(wide);
  const rows = rowsOfTile(view.rows, tile);
  const tiles = TILES.map((id) => [id, t(id === "all" ? "stock.filterAll" : `upload.${id}`)]);

  const tick = (row) => hasBox(row) && (
    <button
      type="button"
      role="checkbox"
      aria-checked={ticks.has(row.row)}
      aria-label={row.name}
      aria-describedby={`upload-line-${row.row}`}
      data-upload-tick={row.row}
      disabled={locked}
      onClick={() => onTick(row.row)}
      className="-m-2 grid h-12 w-12 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring disabled:cursor-not-allowed"
    >
      <TickBox checked={ticks.has(row.row)} />
    </button>
  );
  const tag = ({ group }) => <PosStatusTag compact tone={GROUPS[group].tone}>{t(GROUPS[group].tag)}</PosStatusTag>;
  // A value as it was typed may be any text: it wraps, and never makes its column wider.
  const typed = (row, text) => (row.group === "leftOut" ? <span className="inline-block max-w-28 whitespace-normal [overflow-wrap:anywhere]">{text}</span> : text);

  const columns = table
    ? [
      ...(view.rows.some(hasBox) ? [{ id: "tick" }] : []),
      { id: "name", head: t("items.name"), main: true },
      { id: "price", head: t("upload.price") },
      ...(mayCost ? [{ id: "cost", head: t("upload.cost") }] : []),
      { id: "quantity", head: t("deliveries.quantity") },
      { id: "tag", words: true }
    ]
    : [{ id: "name", main: true }, { id: "tag", words: true }];

  const strip = (row) => {
    const line = <RowLine row={row} id={`upload-line-${row.row}`} withValues={!table} />;
    const mark = { key: row.row, "data-upload-row": row.row, "data-upload-group": row.group };
    if (table) {
      return { ...mark, helper: line, cells: { tick: tick(row), name: row.name, price: typed(row, row.price), cost: typed(row, row.cost), quantity: typed(row, row.quantity), tag: tag(row) } };
    }
    return {
      ...mark,
      cells: {
        name: (
          <span className="flex min-w-0 items-center gap-3">
            {tick(row)}
            <span className="min-w-0">
              <span data-upload-name="" className="block">{row.name}</span>
              <span className="block text-helper font-body text-[#475569]">{line}</span>
            </span>
          </span>
        ),
        tag: tag(row)
      }
    };
  };

  return (
    <>
      <CountTiles filters={tiles} counts={view.counts} selected={tile} onChoose={setTile} mark="data-upload-tile" groupMark="data-upload-tiles" label={t("stock.filters")} wide={wide} />
      {tile === "changed" && rows.length > 0 && (
        <PosSecondaryButton type="button" data-tick-all="" disabled={locked} onClick={onTickAll} className={`${buttonWidth(wide)} shrink-0`}>{t("upload.tickAll")}</PosSecondaryButton>
      )}
      <div ref={boxRef} data-upload-list="" className="pb-3">
        {rows.length ? (
          <LimitedList rows={rows} first={first} resetKey={`${listKey}|${tile}`} rowSelector="[data-strip]">{(shown) => (
            <StripCard aria-label={t("upload.checkTitle")}><StripTable columns={columns} rows={shown.map(strip)} /></StripCard>
          )}</LimitedList>
        ) : <p className="rounded-xl border-2 border-edge-mid bg-white p-4 text-[17px] font-body">{t("stock.noneInFilter")}</p>}
      </div>
    </>
  );
}

function CheckButtons({ wide, rail, n, saving, reading, error, onSave, onChoose }) {
  const nothing = n === 0 && !saving;
  const save = (
    <PosPrimaryButton key="save" type="button" data-upload-save="" disabled={saving || reading || n === 0} aria-describedby={nothing ? "upload-nothing" : undefined} onClick={onSave} className={wide ? "w-60!" : ""}>
      {saving ? t("items.saving") : countWords("save", n)}
    </PosPrimaryButton>
  );
  const another = <PosSecondaryButton key="another" type="button" disabled={saving || reading} onClick={onChoose} className={`${wide ? "w-60" : "w-full"} min-h-14! whitespace-nowrap`}>{t("upload.chooseAnother")}</PosSecondaryButton>;
  return (
    <PosPinnedBar className={`flex flex-col gap-2 pt-3 ${rail ? "-mx-5! px-5!" : ""}`}>
      {error && <Problem>{error}</Problem>}
      {nothing && <p id="upload-nothing" className={`text-helper font-body text-[#475569] ${wide ? "text-right" : "text-center"}`}>{t("upload.nothingToSave")}</p>}
      <div className={wide ? "flex justify-end gap-3" : "flex flex-col gap-2"}>{wide ? [another, save] : [save, another]}</div>
    </PosPinnedBar>
  );
}

const NAMES_SHOWN = 3;

function Saved({ wide, result, headingRef, onDone, onDownload }) {
  const { saved, leftOut, names, notes, reasons } = result;
  return (
    <PosCard data-upload-saved="" className={`mx-auto w-full max-w-[640px] ${wide ? "p-6!" : ""}`}>
      <SectionHeading ref={headingRef} tabIndex={-1} className="flex min-w-0 items-center gap-3 p-0! outline-none">
        <CircleCheck size={30} aria-hidden="true" className="shrink-0 text-primary" />{countWords("saved", saved)}
      </SectionHeading>
      {notes.map(({ code }) => <p key={code} data-upload-note="" className="mt-2 text-[17px] font-body">{SAVE_NOTE_WORDS[code]()}</p>)}
      <PosPrimaryButton type="button" onClick={onDone} className={`mt-4 ${wide ? "w-60! max-w-full" : ""}`}>{t("setup.done")}</PosPrimaryButton>
      {leftOut > 0 && (
        <div data-upload-left-out="" className="mt-4 border-t border-edge pt-4">
          <CardTitle>{countWords("leftOut", leftOut)}</CardTitle>
          {names.length > 0 && <p className="text-[17px] font-body text-[#475569] [overflow-wrap:anywhere]">{names.join(" · ")}</p>}
          {reasons.size > 0 && (
            <PosSecondaryButton type="button" onClick={onDownload} className={`mt-3 ${downloadButton(wide)}`}>
              <Download size={22} aria-hidden="true" className="shrink-0" />{t("upload.downloadLeftOut")}
            </PosSecondaryButton>
          )}
        </div>
      )}
    </PosCard>
  );
}

// A turned phone changes the layout, and PosApp then draws the page anew: the new screen is drawn before the old one is
// gone, and takes over what is open (the file, the ticks). A screen that is left takes it along: nothing is kept.
let openNow = null;

export default function UploadItems({ params = {}, shopName, onBack, onDone, onUpdateParams }) {
  const { wide, mode } = useLayoutContext();
  const mayCost = useCan("set_costs");
  const [before] = useState(() => openNow);
  const [step, setStep] = useState(before?.step ?? "choose");
  const [reading, setReading] = useState(false);
  const [refusal, setRefusal] = useState(before?.refusal ?? "");
  // The file on the check screen: { file, read, uploadId }. One uploadId for every tap and every try.
  const [check, setCheck] = useState(before?.check ?? null);
  const [ticks, setTicks] = useState(() => before?.ticks ?? new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(before?.error ?? "");
  // After save_unknown the same thing is asked again, so the ticks stay as they were sent.
  const [unknown, setUnknown] = useState(before?.unknown ?? false);
  // The earlier upload of the same file: asked about, and then agreed to.
  const [asked, setAsked] = useState(before?.asked ?? null);
  const [agreed, setAgreed] = useState(before?.agreed ?? null);
  const [result, setResult] = useState(before?.result ?? null);
  useEffect(() => {
    const mine = { step, refusal, check, ticks, error, unknown, asked, agreed, result };
    openNow = mine;
    return () => { if (openNow === mine) openNow = null; };
  }, [step, refusal, check, ticks, error, unknown, asked, agreed, result]);
  const input = useRef(null);
  const title = useRef(null);
  const savedHeading = useRef(null);
  const busy = useRef(false);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);

  const view = useMemo(() => (check ? uploadView(check.read, { mayCost }) : null), [check, mayCost]);
  const n = view ? countToSave(view.rows, ticks) : 0;

  useBackBlock(saving);
  // Leaving while it saves loses nothing: the save goes on to its end.
  const { askFirst } = useLeaveGuard(step === "check" && !saving, t("upload.leaveQuestion"));
  // Wiring 95: Back on CHECK asks and then goes to CHOOSE; on CHOOSE and SAVED it leaves the screen.
  const backToChoose = () => askFirst(() => refuse(""));
  useBackHandler(step === "check", backToChoose);
  useBackHandler(asked !== null, () => setAsked(null));

  // Both files are asked for before they are needed, so that no tap waits for them.
  useEffect(() => { loadReader().catch(() => {}); }, []);
  useEffect(() => { if (step === "check") loadSaver().catch(() => {}); }, [step]);
  // The bottom bar gives its place to the two buttons of CHECK (routes.js showsBottomBar).
  useEffect(() => { if (params.uploadStep !== step) onUpdateParams?.({ uploadStep: step }); }, [step]);
  // A new step starts at its top; the title is read, or on SAVED the result, once.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    const heading = step === "saved" ? savedHeading.current : title.current;
    heading?.focus?.({ preventScroll: true });
    heading?.closest?.("[data-page-area]")?.scrollTo?.({ top: 0 });
  }, [step]);

  function refuse(text) {
    setCheck(null);
    setTicks(new Set());
    setError("");
    setRefusal(text);
    setStep("choose");
  }

  async function chooseFile(event) {
    const [file] = event.target.files ?? [];
    // The same file can be chosen again after it was corrected.
    event.target.value = "";
    if (!file || busy.current) return;
    busy.current = true;
    setReading(true);
    setRefusal("");
    setError("");
    let read;
    try {
      read = await readAgainstItems(file);
    } catch (readError) {
      console.error("The file could not be read.", readError);
      read = { ok: false, problem: { code: FILE_CODES.unreadable } };
    }
    busy.current = false;
    if (!open.current) return;
    setReading(false);
    if (!read.ok) {
      refuse(FILE_WORDS[read.problem.code](read.problem, KIND));
      return;
    }
    setCheck({ file, read, uploadId: createId() });
    setTicks(firstTicks(uploadView(read, { mayCost }).rows));
    setUnknown(false);
    setAgreed(null);
    setStep("check");
  }

  // The items changed since the file was read: it is read again, and the ticks on the rows that did not change stay.
  async function checkAgain() {
    const read = await readAgainstItems(check.file);
    if (!open.current) return;
    if (!read.ok) {
      refuse(FILE_WORDS[read.problem.code](read.problem, KIND));
      return;
    }
    setTicks((current) => keptTicks(current, view.rows, uploadView(read, { mayCost }).rows));
    setCheck({ ...check, read });
    setError(saveWords({ code: SAVE_CODES.checkAgain }));
  }

  async function save(agreedUploadId = agreed) {
    if (busy.current || n === 0) return;
    busy.current = true;
    setSaving(true);
    setError("");
    const { read, uploadId } = check;
    try {
      const { saveItemsUpload } = await loadSaver();
      const answer = await saveItemsUpload({ read, uploadId, ticked: tickedChanges(view.rows, ticks), leftOut: untickedRows(view.rows, ticks), agreedUploadId });
      if (!open.current) return;
      setUnknown(answer.problem?.code === SAVE_CODES.unknown);
      if (answer.ok) {
        const out = rowsLeftOut(view.rows, ticks);
        setResult({ saved: answer.created + answer.changed, notes: answer.notes, leftOut: out.length, names: out.map(({ name }) => name).filter(Boolean).slice(0, NAMES_SHOWN), read, reasons: downloadReasons(out) });
        setStep("saved");
      } else if (answer.problem.code === SAVE_CODES.sameFile) setAsked(answer.problem);
      else if (answer.problem.code === SAVE_CODES.checkAgain) await checkAgain();
      else if (answer.problem.code === SAVE_CODES.otherShop) refuse(saveWords(answer.problem));
      else setError(saveWords(answer.problem));
    } catch (saveError) {
      console.error("The upload could not be saved.", saveError);
      if (open.current) setError(saveWords({ code: SAVE_CODES.failed }));
    } finally {
      busy.current = false;
      if (open.current) setSaving(false);
    }
  }

  function toggle(row) {
    setTicks((current) => {
      const next = new Set(current);
      if (!next.delete(row)) next.add(row);
      return next;
    });
  }

  function uploadAgain() {
    const { uploadId } = asked;
    setAsked(null);
    setAgreed(uploadId);
    void save(uploadId);
  }

  const chooseAnother = () => input.current?.click();
  const checking = step === "check";
  const rail = mode === "rail";

  return (
    <PosPage wide={wide} rail={rail} className={`flex flex-col gap-3 ${checking ? BOTTOM_ROW_PAGE : ""}`}>
      <div>
        <ScreenHeader wide={wide} title={t(checking ? "upload.checkTitle" : "upload.title")} titleProps={{ ref: title, tabIndex: -1 }} onBack={checking ? backToChoose : onBack} backProps={{ disabled: saving }} />
        <p data-upload-shop="" className="text-center text-[17px] font-body text-[#475569] [overflow-wrap:anywhere]">{t("upload.goingInto", { shop: shopName })}</p>
      </div>
      {/* No accept: some phones give a .csv another type and would show it grey. The reader refuses what is no CSV. */}
      <input data-field-exempt="file" ref={input} type="file" onChange={(event) => void chooseFile(event)} className="hidden" tabIndex={-1} />
      {step === "choose" && <Choose wide={wide} reading={reading} refusal={refusal} onChoose={chooseAnother} />}
      {checking && (
        <>
          <CheckList
            key={check.uploadId}
            view={view}
            listKey={check.uploadId}
            mayCost={mayCost}
            ticks={ticks}
            locked={saving || reading || unknown}
            onTick={toggle}
            onTickAll={() => setTicks((current) => withAllChanges(current, view.rows))}
            table={mode === "sidebar"}
            wide={wide}
          />
          <CheckButtons wide={wide} rail={rail} n={n} saving={saving} reading={reading} error={error} onSave={() => void save()} onChoose={chooseAnother} />
        </>
      )}
      {step === "saved" && <Saved wide={wide} result={result} headingRef={savedHeading} onDone={onDone} onDownload={() => downloadLeftOut(result.read, result.reasons)} />}
      {asked && (
        <LeaveDraftDialog
          question={saveWords({ ...asked, date: formatDate(asked.savedAt) })}
          stayLabel={t("sell.cancel")}
          leaveLabel={t("upload.again")}
          narrowOnWide
          onStay={() => setAsked(null)}
          onLeave={uploadAgain}
        />
      )}
    </PosPage>
  );
}
