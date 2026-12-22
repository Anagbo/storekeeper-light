import { currentShopDatabase } from "../db/db.js";
import { assertCan } from "../db/ownerOnly.js";
import { readShopMoney } from "../db/shopMoneyReader.js";
import { getShopState } from "../db/shopState.js";
import { upToToday } from "../pos/myMoneyPeriod.js";
import { SHOW_PROFIT_PREFERENCE } from "../pos/myMoneyReport.js";
import { can } from "../sync/role.js";
import { buildCsv } from "./buildCsv.js";
import { buildWorkbook } from "./buildWorkbook.js";
import { dailySummary } from "./dailySummary.js";
import { saveFile } from "./saveFile.js";

const BUILDERS = Object.freeze({
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", build: buildWorkbook },
  csv: { type: "text/csv;charset=utf-8", build: buildCsv }
});

// The Daily summary of the open shop over a period of What sells ({ from, to, start, end }), built on this phone and
// saved as a file; the days after today are left out. format: "xlsx" (drawn in `look`) or "csv". unnamed: what the app calls a shop with no name yet.
// The file is handed over only when it is whole; whatever goes wrong before that leaves nothing behind.
export async function exportDailySummary({ format, period: shown, look, unnamed }) {
  assertCan("view_reports");
  const { type, build } = BUILDERS[format];
  const period = upToToday(shown);
  const read = await readShopMoney(getShopState().shopId, { start: period.start, end: period.end }, { database: currentShopDatabase() });
  // As the profit cards of My money: the right to see profit, and the shop's Show estimated profit switch. Hide amounts
  // does not change a file: the owner asked for it by a tap.
  const profit = can("view_profit") && read.record?.[SHOW_PROFIT_PREFERENCE] !== false;
  const report = dailySummary({ shops: [{ ...read, name: read.name || unnamed }], period, profit });
  const content = await build(report, look);
  saveFile(content, type, `Daily summary ${period.from} to ${period.to}.${format}`);
}
