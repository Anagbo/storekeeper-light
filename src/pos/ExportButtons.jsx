import { useState } from "react";
import { exportScreen } from "../export/exportScreen.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./i18n.js";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { useExportLook } from "./useExportLook.js";
import { LoadLine } from "./WhatSellsMoney.jsx";

const FORMATS = [["xlsx", "export.excel"], ["csv", "export.csv"]];

// The screen's own report as a file (docs/handoff/export-standard.md, BUTTONS): Excel and CSV side by side. While its
// file is made a button is disabled and keeps its label. screen: "whatSells", "stock", "customers" or "allShops"
// (exportScreen.js). period: the period object the screen shows; Stock has none for its file. combined: on My money, All
// shops, what loadCombinedShops gave; without it the file is of the open shop.
export function ExportButtons({ screen, period = null, combined = null, wide = false, className = "" }) {
  const allowed = useCan("view_reports");
  const [busy, setBusy] = useState([]);
  const [failed, setFailed] = useState(false);
  const look = useExportLook();
  if (!allowed || !look) return null;
  async function save(format) {
    setFailed(false);
    setBusy((now) => [...now, format]);
    try {
      await exportScreen({ screen, format, look, period, combined });
    } catch (error) {
      console.error("Could not make the file.", error);
      setFailed(true);
    } finally {
      setBusy((now) => now.filter((one) => one !== format));
    }
  }
  return (
    <div data-export-buttons="" className={`min-w-0 ${wide ? "w-full max-w-[420px]" : ""} ${className}`}>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {FORMATS.map(([format, label]) => (
          <PosSecondaryButton key={format} type="button" data-export={format} disabled={busy.includes(format)} onClick={() => save(format)} className="min-h-14! min-w-0 text-[17px]!">{t(label)}</PosSecondaryButton>
        ))}
      </div>
      {failed && <LoadLine loaded={{ failed: true }} failed={t("details.loadFailed")} />}
    </div>
  );
}
