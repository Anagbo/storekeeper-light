import { useEffect, useRef } from "react";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { SheetHandle, SheetHeader } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";

// rules_global.phone_download: the sheet of the download button (ExportButtons.jsx), below 1024px only. children: the
// two buttons and what went wrong; the first button has the focus. It loads with the screens that have files, never
// with PosApp.
export function DownloadSheet({ onClose, children }) {
  const sheetRef = useRef(null);
  useBackHandler(true, onClose);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    sheetRef.current?.querySelector?.("[data-export]")?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  return (
    <div data-download-sheet="" className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-title"
        onKeyDown={handleKeyDown}
        className={`safe-bottom relative flex max-h-full w-full min-w-0 flex-col gap-3 overflow-y-auto bg-white p-5 shadow-2xl ${SHEET_EDGE}`}
      >
        <SheetHandle />
        <SheetHeader title={t("export.download")} titleId="download-title" onClose={onClose} closeLabel={t("collect.close")} />
        {children}
      </section>
    </div>
  );
}
