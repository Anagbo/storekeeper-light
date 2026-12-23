import { EXPORT_LOOKS } from "../export/looks.js";
import { posText as t } from "./i18n.js";
import { LookRow } from "./LookRow.jsx";
import { useExportLook } from "./useExportLook.js";

// The title bar, the headings and the first shop's rows; Plain has only white and its grey.
const coloursOf = (look) => (look.plain ? ["FFFFFF", look.grey] : [look.title, look.header, look.shops[0].fill]).map((hex) => `#${hex}`);
const OPTIONS = Object.entries(EXPORT_LOOKS).map(([key, look]) => ({ value: key, label: t(`exportLook.${key}`), swatch: coloursOf(look) }));

// How the shop's Excel files are drawn, on 47 under Colours (docs/handoff/export-standard.md, Setting).
export default function ExcelLookRow(props) {
  const shown = useExportLook();
  return <LookRow kind="export" capability="choose_export_look" id="export-look" name="export-look" label={t("settings.excelLook")} hint={t("settings.excelLookHint")} options={OPTIONS} shown={shown} {...props} />;
}
