import { useRef, useState } from "react";
import { BackupIncompleteError, BackupShopError, BackupVersionError, exportDatabaseToJson, importDatabaseFromJson, validateBackupData } from "../utils/backup.js";
import { FileActionButton, useFileAction } from "./FileActionButton.jsx";
import { posText as t } from "./i18n.js";
import { PosActionBar, PosPage, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";
import { SETTINGS_CARD, SettingsPane, useSettingsPane } from "./SettingsPane.jsx";
import { useLayoutContext } from "./layout.js";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// Screen 71 (brief 3.13): Backup and restore as a normal screen with Back. Layout only: the backup
// and restore logic is the existing one in utils/backup.js. Restore asks first; a file that cannot
// be used shows one plain message and changes nothing, never the raw error.
// Flat sections on the white pane (Settings panes, decided 2 Dec 2026): no card, no fill; a thin divider between the two.
const saveClass = "flex flex-col gap-[10px] pb-5";
const restoreClass = "flex flex-col gap-[10px] border-t-2 border-edge pt-5";
// The two card icons are the prototype's own drawings (26px, 2.2 stroke), green.
function CardIcon({ name, path }) {
  return (
    <svg data-icon={name} width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-primary-alt">
      <path d={path} />
    </svg>
  );
}
// What the page does and what to keep private: normal text, not a helper line (sweep_30b point 27).
const textClass = "text-[17px] font-body text-[#0F172A]";
// Soft look run 3: Save a backup is the filled green, Restore the tint, neither with an outline; disabled is the grey.
const buttonBase = `flex h-14 w-full items-center justify-center rounded-2xl border-2 px-4 text-[18px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring border-transparent ${SECONDARY_DISABLED}`;

function countRecords(data) {
  return Object.values(data).reduce((sum, records) => sum + (Array.isArray(records) ? records.length : 0), 0);
}

export default function BackupRestore({ onBack }) {
  const wideDialog = useWideDialogs();
  // Wide Settings (D13d): drawn in the Settings pane, without Back. The two sections are flat (no tile) with the
  // phone's download and upload arrows; the buttons keep their looks, each at the right end of its section.
  const pane = useSettingsPane();
  // Phone only (below 768px, layout.js): each section is a bordered box with its title above it (decided 11 Dec 2026).
  const boxed = useLayoutContext().mode === "phone" && !pane;
  const boxClass = boxed ? `flex flex-col gap-[10px] ${SETTINGS_CARD} p-[14px]` : null;
  // rules_global.screen_hierarchy: above a phone box the title is a section heading, inside the flat pane a card title.
  const Heading = boxed ? SectionHeading : CardTitle;
  const headingProps = boxed ? { className: "min-w-0" } : { as: "h2" };
  const fileInput = useRef(null);
  // A ref as well as the state, so a second tap in the same frame sees the first one.
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  // The spinner and the tick of Download backup (rules_global.file_action_feedback).
  const download = useFileAction();
  useBackBlock(busy);
  const [pending, setPending] = useState(null);
  // The phone's Back answers the restore question as Cancel does.
  useBackHandler(Boolean(pending), () => setPending(null));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function reset() {
    setMessage("");
    setError("");
  }

  async function downloadBackup() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    reset();
    try {
      await download.run("backup", () => exportDatabaseToJson());
      setMessage(t("backup.downloaded"));
    } catch (backupError) {
      console.error("Could not export the local database.", backupError);
      setError(t("backup.downloadFailed"));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  // Reading the file only: nothing is changed until Restore is chosen on the question below.
  async function chooseFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busyRef.current) return;
    reset();
    setPending(null);
    try {
      const backup = JSON.parse(await file.text());
      setPending({ file, count: countRecords(validateBackupData(backup)) });
    } catch (readError) {
      console.error("Could not use the chosen backup file.", readError);
      setError(readError instanceof BackupVersionError ? t(readError.older ? "backup.olderVersion" : "backup.otherVersion")
        : readError instanceof BackupIncompleteError ? t("backup.incomplete") : t("backup.badFile"));
    }
  }

  async function restore() {
    if (busyRef.current || !pending) return;
    busyRef.current = true;
    setBusy(true);
    reset();
    try {
      const result = await importDatabaseFromJson(pending.file);
      // Only what the restore returns exactly: the records in the file and how many saved rows were kept.
      const kept = Number.isSafeInteger(result?.skippedLedgerRows) ? result.skippedLedgerRows : 0;
      const total = Object.entries(result ?? {}).reduce((sum, [key, value]) => sum + (key !== "skippedLedgerRows" && key !== "signaturesLeftOut" && key !== "looksLeftOut" && Number.isSafeInteger(value) ? value : 0), 0);
      const parts = [t("backup.finished"), total === 1 ? t("backup.inFileOne") : t("backup.inFileMany", { total })];
      if (kept > 0) parts.push(kept === 1 ? t("backup.keptOne") : t("backup.keptMany", { kept }));
      // Wiring 71 (16 Nov 2026): signatures that could not be read were left out; the rest restored.
      const leftOut = Number.isSafeInteger(result?.signaturesLeftOut) ? result.signaturesLeftOut : 0;
      if (leftOut > 0) parts.push(leftOut === 1 ? t("backup.signaturesLeftOutOne") : t("backup.signaturesLeftOutMany", { count: leftOut }));
      setPending(null);
      setMessage(parts.join(" "));
    } catch (restoreError) {
      console.error("Could not restore the local database.", restoreError);
      setPending(null);
      setError(restoreError instanceof BackupVersionError ? t(restoreError.older ? "backup.olderVersion" : "backup.otherVersion")
        : restoreError instanceof BackupShopError ? t("backup.otherShop")
        : restoreError instanceof BackupIncompleteError ? t("backup.incomplete")
        : restoreError instanceof TypeError ? t("backup.badFile") : t("backup.restoreFailed"));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const content = (
    <>
      <p className={textClass}>{t("backup.intro")}</p>

      <section aria-labelledby="backup-save-title" data-backup-tile="save" className={boxed ? "flex flex-col gap-2" : saveClass}>
        <div className="flex items-center gap-[10px]">
          <CardIcon name="download" path="M12 3v12m0 0l-4-4m4 4l4-4M4 20h16" />
          <Heading id="backup-save-title" {...headingProps}>{t("backup.saveTitle")}</Heading>
        </div>
        <div data-backup-box={boxed ? "save" : undefined} className={boxed ? boxClass : "contents"}>
        <p className={textClass}>{t("backup.saveHelp")}</p>
        <p className={textClass}>{t("backup.privacy")}</p>
        <PosActionBar pane={Boolean(pane)}><FileActionButton look="button" phase={download.phaseOf("backup")} onClick={() => void downloadBackup()} disabled={busy} className={`${buttonBase} gap-2 bg-primary-alt text-on-primary`}>
          {busy && !download.busy ? t("backup.working") : t("backup.download")}
        </FileActionButton></PosActionBar>
        </div>
      </section>

      <section aria-labelledby="backup-restore-title" data-backup-tile="restore" className={boxed ? "mt-1 flex flex-col gap-2" : restoreClass}>
        <div className="flex items-center gap-[10px]">
          <CardIcon name="upload" path="M12 21V9m0 0l-4 4m4-4l4 4M4 4h16" />
          <Heading id="backup-restore-title" {...headingProps}>{t("backup.restoreTitle")}</Heading>
        </div>
        <div data-backup-box={boxed ? "restore" : undefined} className={boxed ? boxClass : "contents"}>
        <p className={textClass}>{t("backup.restoreHelp")}</p>
        <PosActionBar pane={Boolean(pane)}><button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
          className={`${buttonBase} ${SECONDARY_TINT}`}
        >
          {t("backup.choose")}
        </button></PosActionBar>
        <input data-field-exempt="file" ref={fileInput} type="file" accept="application/json,.json" onChange={(event) => void chooseFile(event)} className="hidden" tabIndex={-1} />
        </div>
      </section>

      {pending && (() => {
        const confirmBody = (
          <>
          <CardTitle as="h2" id="backup-confirm-title">{t("backup.confirmTitle")}</CardTitle>
          <p className="text-[17px] font-body">{pending.count === 1 ? t("backup.foundOne") : t("backup.foundMany", { count: pending.count })}</p>
          <p className="text-[17px] text-slate-800">{t("backup.confirmBody")}</p>
          <DialogButtons>
            <PosSecondaryButton type="button" onClick={() => void restore()} disabled={busy}>{t("backup.restore")}</PosSecondaryButton>
            <PosSecondaryButton type="button" autoFocus onClick={() => setPending(null)} disabled={busy}>{t("backup.cancel")}</PosSecondaryButton>
          </DialogButtons>
          </>
        );
        // wide_layout.page_types.dialog: on wide the restore confirm is the shared WideDialog over 71;
        // Escape and a scrim click are Cancel, not while the restore runs.
        if (wideDialog) {
          return (
            <WideDialog labelledBy="backup-confirm-title" onClose={() => { if (!busy) setPending(null); }}>
              <div className="flex flex-col gap-2">{confirmBody}</div>
            </WideDialog>
          );
        }
        return (
          <section aria-labelledby="backup-confirm-title" className="flex flex-col gap-2 rounded-[18px] border border-edge bg-white p-4">{confirmBody}</section>
        );
      })()}

      {message && <p role="status" className="rounded-xl border-2 border-status-green-900 bg-status-green-50 p-3 text-[17px] font-body text-status-green-950">{message}</p>}
      {error && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{error}</p>}
    </>
  );
  if (pane) return <SettingsPane id="backup" title={t("backup.title")}>{content}</SettingsPane>;
  return (
    <PosPage className="flex flex-col gap-[14px]">
      <ScreenHeader title={t("backup.title")} onBack={onBack} backProps={{ disabled: busy }} />
      {content}
    </PosPage>
  );
}
