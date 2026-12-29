import { posText as t } from "./startTexts.js";

// rules_global.small_fixes_221 points 2 and 7: a tap whose lazy file did not arrive says so where it was tapped.
// The browser may keep a failed file for as long as the page is open, so the advice is to close the app.
export default function CouldNotOpen(props) {
  return <p {...props} role="alert" className="shrink-0 rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("sale.couldNotOpen")}</p>;
}
