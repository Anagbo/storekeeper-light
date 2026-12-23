import { useState } from "react";
import { exportScreen, TooManyRowsError } from "../export/exportScreen.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { useExportLook } from "./useExportLook.js";
import { LoadLine } from "./WhatSellsMoney.jsx";

const FORMATS = [["xlsx", "export.excel"], ["csv", "export.csv"]];

// The width on wide, for the header that holds them (ScreenHeader rightWidth).
export const EXPORT_WIDTH_PX = 248;

// The screen's own report as a file (docs/handoff/export-standard.md, BUTTONS): Excel and CSV side by side. While its
// file is made a button is disabled and keeps its label. screen: "whatSells", "stock", "customers" or "allShops"
// (exportScreen.js). period: the period object the screen shows; Stock has none for its file. combined: on My money, All
// shops, what loadCombinedShops gave; without it the file is of the open shop. wide: in the right slot of the screen's
// header, beside the title (rules_global.wide_v2 F), two buttons of 120px; what went wrong stands under them.
export function ExportButtons({ screen, period = null, combined = null, wide = false, className = "" }) {
  const allowed = useCan("view_reports");
  const [busy, setBusy] = useState([]);
  // What went wrong, and for which days: another period takes the line away.
  const [failed, setFailed] = useState(null);
  const look = useExportLook();
  if (!allowed || !look) return null;
  const days = `${period?.from}-${period?.to}`;
  async function save(format) {
    setFailed(null);
    setBusy((now) => [...now, format]);
    try {
      await exportScreen({ screen, format, look, period, combined });
    } catch (error) {
      const tooMany = error instanceof TooManyRowsError;
      if (!tooMany) console.error("Could not make the file.", error);
      setFailed({ days, words: tooMany ? "export.tooManyRows" : "details.loadFailed" });
    } finally {
      setBusy((now) => now.filter((one) => one !== format));
    }
  }
  return (
    <div data-export-buttons="" className={`min-w-0 ${className}`} style={wide ? { width: EXPORT_WIDTH_PX } : undefined}>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {FORMATS.map(([format, label]) => (
          <PosSecondaryButton key={format} type="button" data-export={format} disabled={busy.includes(format)} onClick={() => save(format)} className="min-h-14! min-w-0 text-[17px]!">{t(label)}</PosSecondaryButton>
        ))}
      </div>
      {failed?.days === days && <LoadLine loaded={{ failed: true }} failed={t(failed.words)} />}
    </div>
  );
}
