import { useEffect, useRef, useState } from "react";
import { Undo2 } from "lucide-react";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { createId } from "../lib/ids.js";
import { askTwice, withLimit } from "../lib/loadingLimit.js";
import { useCan } from "../sync/role.js";
import { SAVE_CODES, UNDO_CODES } from "../upload/codes.js";
import { lastUpload } from "../upload/oldValues.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { useOtherSellerChosen } from "./otherSeller.js";
import { PosCard, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { SAVE_WORDS } from "./uploadWords.js";

// Undo this upload (rules_global.upload_undo), one shared piece for 95 and 96: the card on CHOOSE, the button on SAVED, and
// the question of both. What goes back and the undo itself are src/upload/undoUpload.js.
const loadUndo = () => withLimit(askTwice(() => import("../upload/undoUpload.js")));

const countWords = (name, n) => t(`upload.${name}${n === 1 ? "One" : "Many"}`, { n });

// The rights the undo asks (undoRights.js). A locked phone has none of them. Correcting a delivery is the owner's: not
// while somebody else is chosen on a shared phone.
function useMayUndo(kind, last) {
  const rights = {
    edit_items: useCan("edit_items"),
    delete_records: useCan("delete_records"),
    count_stock: useCan("count_stock"),
    receive_stock: useCan("receive_stock"),
    correct_debts: useCan("correct_debts")
  };
  const otherSeller = useOtherSellerChosen();
  return Boolean(last) && last.needs.every((name) => rights[name]) && (kind !== "stock" || otherSeller === false);
}

// step: "choose" offers the last upload of this kind, "saved" only the one that was just saved (savedId). onUndone: it was
// undone. askedBefore: the question that was open before the phone was turned (openNow in UploadItems.jsx).
// → { last, working, problem, open, asked, question }: `question` is the dialog, or null.
export function useUploadUndo({ kind, step, savedId, askedBefore = null, onUndone }) {
  const [last, setLast] = useState(null);
  const [reads, setReads] = useState(0);
  const [working, setWorking] = useState(false);
  const [asked, setAsked] = useState(askedBefore); // { attemptId, and what askUndo gave }
  const [undoing, setUndoing] = useState(false);
  const [problem, setProblem] = useState("");
  const busy = useRef(false);
  const live = useRef(true);
  // An undo without an answer: when that upload is gone afterwards, it was undone.
  const unsure = useRef(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const offered = step === "choose" || step === "saved";
  useEffect(() => {
    let here = true;
    setProblem("");
    setLast(null);
    if (offered) {
      lastUpload(kind).then(
        (upload) => { if (here) setLast(step === "saved" && upload?.uploadId !== savedId ? null : upload); },
        (error) => console.error("The last upload could not be read.", error)
      );
    }
    return () => { here = false; };
  }, [kind, step, savedId, reads]);
  const may = useMayUndo(kind, last);
  // Asked for before it is needed, so that no tap waits for it.
  useEffect(() => { if (may) loadUndo().catch(() => {}); }, [may]);

  const close = () => setAsked(null);
  useBackBlock(undoing);
  useBackHandler(asked !== null, () => { if (!undoing) close(); });

  function finished(uploadId) {
    unsure.current = null;
    setAsked(null);
    setReads((count) => count + 1);
    onUndone(uploadId);
  }

  // Nothing was undone. The numbers of now, or a line that says why.
  function refused({ code, goBack, stay }, uploadId) {
    if (code === UNDO_CODES.otherNumbers && goBack > 0) {
      setAsked((current) => ({ ...current, goBack, stay }));
      return;
    }
    if (code === UNDO_CODES.gone && unsure.current === uploadId) {
      finished(uploadId);
      return;
    }
    setAsked(null);
    if (code === UNDO_CODES.gone || code === SAVE_CODES.otherShop) {
      setReads((count) => count + 1);
      return;
    }
    if (code === SAVE_CODES.unknown) unsure.current = uploadId;
    setProblem(code === UNDO_CODES.otherNumbers ? t("upload.cannotUndo") : (SAVE_WORDS[code] ?? SAVE_WORDS[SAVE_CODES.failed])({}));
  }

  async function run(setRunning, uploadId, work) {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setProblem("");
    try {
      await work(await loadUndo());
    } catch (error) {
      console.error("The upload could not be undone.", error);
      if (live.current) refused({ code: SAVE_CODES.failed }, uploadId);
    } finally {
      busy.current = false;
      if (live.current) setRunning(false);
    }
  }

  const open = () => run(setWorking, last.uploadId, async ({ askUndo }) => {
    const answer = await askUndo({ uploadId: last.uploadId });
    if (!live.current) return;
    if (!answer.ok) refused(answer.problem, last.uploadId);
    else if (answer.goBack === 0) setProblem(t("upload.cannotUndo"));
    else setAsked({ ...answer, attemptId: createId() });
  });

  const confirm = () => run(setUndoing, asked.uploadId, async ({ undoUpload }) => {
    const { attemptId, ...question } = asked;
    const answer = await undoUpload({ question, attemptId });
    if (!live.current) return;
    if (answer.ok) finished(asked.uploadId);
    else refused(answer.problem, asked.uploadId);
  });

  const question = asked && (
    <LeaveDraftDialog
      question={t("upload.undoQuestion")}
      note={<><CountLine name="goBack" n={asked.goBack} />{asked.stay > 0 && <CountLine name="stay" n={asked.stay} />}</>}
      stayLabel={undoing ? t("items.saving") : t("upload.undo")}
      leaveLabel={t("sell.cancel")}
      pair
      busy={undoing}
      onStay={() => void confirm()}
      onLeave={close}
      onDismiss={() => { if (!undoing) close(); }}
    />
  );
  return { last: may ? last : null, working, problem, open: () => void open(), asked, question };
}

// "58 items go back to how they were.": the number and its word stand out.
function CountLine({ name, n }) {
  const [, count, rest] = /^(\S+ \S+)(.*)$/.exec(countWords(name, n));
  return <span data-undo-count={name} className="block"><strong className="font-amount text-[#0F172A]">{count}</strong>{rest}</span>;
}

export function UndoButton({ undo, disabled = false, className = "" }) {
  return (
    <PosSecondaryButton type="button" data-upload-undo="" disabled={disabled || undo.working} onClick={undo.open} className={className}>
      <Undo2 size={22} aria-hidden="true" className="shrink-0" />{t(undo.working ? "items.loading" : "upload.undo")}
    </PosSecondaryButton>
  );
}

// The line that takes the place of an undone upload on CHOOSE.
export function UndoneLine() {
  return <p role="status" data-upload-undone="" className="mx-auto w-full max-w-[640px] rounded-xl border-2 border-status-green-900 bg-status-green-50 p-3 text-[17px] font-body text-status-green-950">{t("upload.undone")}</p>;
}

// On CHOOSE, under the line Nothing is saved until you have checked the list.
export function LastUploadCard({ undo, wide, disabled, buttonClass, problem }) {
  if (!undo.last) return null;
  const { savedAt, saved } = undo.last;
  return (
    <PosCard data-upload-last="" className={`mx-auto w-full max-w-[640px] ${wide ? "px-6!" : ""}`}>
      <div className={wide ? "flex items-center justify-between gap-4" : "flex flex-col gap-3"}>
        <div className="min-w-0">
          <CardTitle as="h2">{t("upload.last")}</CardTitle>
          <p className="text-[17px] font-body text-[#475569]"><span className="whitespace-nowrap">{formatDate(savedAt)}, {formatTime(savedAt)}</span> · <span className="whitespace-nowrap">{countWords("saved", saved)}</span></p>
        </div>
        <UndoButton undo={undo} disabled={disabled} className={`${buttonClass} shrink-0`} />
      </div>
      {problem}
    </PosCard>
  );
}
