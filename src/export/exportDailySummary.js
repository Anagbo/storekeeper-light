import { currentShopDatabase } from "../db/db.js";
import { assertCan } from "../db/ownerOnly.js";
import { readShopMoney } from "../db/shopMoneyReader.js";
import { getShopState } from "../db/shopState.js";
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

// The Daily summary of the open shop over a period of What sells ({ from, to, start, end }), built on this phone and
// saved as a file; the days after today are left out. format: "xlsx" (drawn in `look`) or "csv". unnamed: what the app calls a shop with no name yet.
// The file is handed over only when it is whole; whatever goes wrong before that leaves nothing behind.
export async function exportDailySummary({ format, period: shown, look, unnamed }) {
  assertCan("view_reports");
  const { type, build } = BUILDERS[format];
  const period = upToToday(shown);
  const read = await readShopMoney(getShopState().shopId, { start: period.start, end: period.end }, { database: currentShopDatabase() });
  const report = dailySummary({ shops: [{ ...read, name: read.name || unnamed }], period, profit: can("view_profit") });
  const content = await build(report, look);
  saveFile(content, type, `Daily summary ${period.from} to ${period.to}.${format}`);
}
