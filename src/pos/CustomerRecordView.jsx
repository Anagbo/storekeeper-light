import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { displayName } from "../lib/displayName.js";
import { formatGhs, getOutstandingDebtPesewas } from "../lib/money.js";
import { loadCustomerHistory } from "../utils/loadCustomerDebtHistory.js";
import { groupCollectionHistory } from "./historyRows.js";
import EventRows from "./EventRows.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { PosPage, useTaskColumn } from "./PosComponents.jsx";
import { ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { SOFT_TILE } from "./softTile.js";

// Wiring 73 "Show {Name} the record" (rules_global.customer_proof, 16 Nov 2026). Look-only, for the
// customer to read: the balance as "You owe", then what happened, newest first. Paid rows, credit rows
// (what for, Signed ✓ or Not signed) and every balance correction from 54 as its own dashed card (old →
// new, reason). No edit, collect, correct, reminder or delete controls; no profit, cost, other
// customers, totals or phone numbers. Amounts are never hidden by Hide amounts (this is one person).
// The person is found by id only (data model 1C); customerName is the name to show when no person
// record is saved under that id.
export async function loadCustomerRecord({ customerId, customerName }) {
  if (!customerId) return null;
  const customer = await db.customers.get(customerId);
  const shownName = customer?.name ?? customerName ?? "";
  if (!shownName.trim()) return null;
  const id = customerId;
  const debts = await db.debts.where("customerId").equals(id).toArray();
  const history = await loadCustomerHistory(id);
  return {
    name: shownName,
    balancePesewas: getOutstandingDebtPesewas(debts),
    rows: groupCollectionHistory(history.events)
  };
}

// onBack is the ordinary Back (to 29/43); onBackToShop is "Back to shop", which goes to the start, Sell
// (layout_v2 point 12). Without it the button is a plain Back.
export default function CustomerRecordView({ params = {}, onBack, onBackToShop }) {
  // Wide: inside the task column panel, where Back to shop is not stretched to the panel's width.
  const taskColumn = useTaskColumn();
  const data = useLiveQuery(
    () => loadCustomerRecord({ customerId: params.customerId, customerName: params.customerName }),
    [params.customerId, params.customerName],
    undefined
  );
  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={data ? displayName(data.name) : ""} onBack={onBack} />
      {data === undefined ? (
        <p role="status" className="text-lg">{t("app.loadingScreen")}</p>
      ) : !data ? (
        <p role="alert" className="text-lg">{t("record.notFound")}</p>
      ) : (
        <>
          <section className={`amount-fit-container ${SOFT_TILE} px-4 py-3`}>
            <p className="text-[17px] font-name text-slate-600">{t("record.youOwe")}</p>
            <p className="amount-fit font-amount-big leading-tight tabular-nums text-[#0F172A]" style={{ fontSize: "40px" }}>{formatGhs(data.balancePesewas)}</p>
          </section>
          {/* Wiring 73 notice (16 Nov 2026): one plain line right under You owe, so a long history never
              pushes it off screen. */}
          <p data-record-notice="" className="text-[17px] text-slate-600">{t("record.notice")}</p>
          <SectionHeading>{t("collect.onTimeHistory")}</SectionHeading>
          {data.rows.length ? (
            <LimitedList rows={data.rows}>{(shownRows) => (
              <ul className="flex flex-col gap-2.5">
                {shownRows.map((event) => <EventRows key={event.id} event={event} creditTitle={t("record.tookOnCredit")} />)}
              </ul>
            )}</LimitedList>
          ) : <p className="text-lg text-slate-800">{t("record.nothingYet")}</p>}
        </>
      )}
      <button type="button" onClick={onBackToShop ?? onBack} className={`h-[60px] ${taskColumn ? "w-60 self-center" : "w-full"} rounded-2xl border-[3px] border-transparent bg-primary px-3 text-xl font-button text-on-primary`}>
        {t("record.backToShop")}
      </button>
    </PosPage>
  );
}
