import { assertCan } from "../db/ownerOnly.js";
import { getShopState } from "../db/shopState.js";
import { NOT_IN_TOTAL, readShopEntries, reasonFor, showsProfit } from "../pos/combinedMoney.js";
import { reasonLine, shopLabel } from "../pos/MyMoneyShops.jsx";
import { upToToday } from "../pos/myMoneyPeriod.js";
import { can } from "../sync/role.js";
import { buildCsv } from "./buildCsv.js";
import { buildWorkbook } from "./buildWorkbook.js";
import { dailySummary } from "./dailySummary.js";
import { saveFile } from "./saveFile.js";

const BUILDERS = Object.freeze({
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", build: buildWorkbook },
  csv: { type: "text/csv;charset=utf-8", build: buildCsv }
});

const openShopOnly = () => {
  const { shopId } = getShopState();
  return { shops: [{ id: shopId, name: "" }], openId: shopId };
};

// The Daily summary over the period a screen shows ({ kind, from, to, start, end }), built on this phone and saved as a
// file; the days after today are left out. format: "xlsx" (drawn in `look`) or "csv". combined: the shops of My money,
// All shops, as loadCombinedShops gives them; without it the open shop alone. Each shop is read now, one after the
// other, with the read-only reader of My money, and the shops in the file are the ones in its total (reasonFor); the
// others are named in the file with their reason.
// The file is handed over only when it is whole; whatever goes wrong before that leaves nothing behind.
export async function exportDailySummary({ format, period: shown, look, combined = null }) {
  assertCan("view_reports");
  const { type, build } = BUILDERS[format];
  const period = upToToday(shown);
  const { shops, openId, listedIds, sessionShops } = combined ?? openShopOnly();
  const { entries, openRead, openCurrency } = await readShopEntries({ period, shops, openId, listedIds, sessionShops });
  const all = entries.map((entry) => {
    const reason = reasonFor(entry, openCurrency);
    return { ...entry.read, reason, name: shopLabel(entry.name || entry.read?.name, reason === NOT_IN_TOTAL.parked) };
  });
  const included = all.filter(({ reason }) => !reason);
  if (included.length === 0) throw new Error("No shop could be read for the file.");
  const report = dailySummary({
    shops: included,
    leftOut: all.filter(({ reason }) => reason).map(({ name, reason }) => ({ name, why: reasonLine(reason) })),
    period,
    // As the profit cards of My money: the right to see profit, and the Show estimated profit switch. Hide amounts does
    // not change a file: the owner asked for it by a tap.
    profit: can("view_profit") && showsProfit(openRead)
  });
  const content = await build(report, look);
  saveFile(content, type, `Daily summary ${period.from} to ${period.to}.${format}`);
}
