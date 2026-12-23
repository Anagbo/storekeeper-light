import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { currentActorId } from "../db/envelope.js";
import { loadHideAmounts } from "../db/preferences.js";
import { getFinancialTransactions } from "../lib/money.js";
import { hasLockPin } from "../sync/ownerLock.js";
import { bestCustomers } from "./bestCustomers.js";
import { BestCustomers } from "./BestCustomers.jsx";
import { useRead } from "./DetailsList.jsx";
import { EXPORT_WIDTH_PX, ExportButtons } from "./ExportButtons.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { keptSellerNames } from "./myMoneyReport.js";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { loadOwedByAge } from "./owed.js";
import { OwedByAge } from "./OwedByAge.jsx";
import { periodBefore } from "./periodBefore.js";
import { PosPage } from "./PosComponents.jsx";
import { ScreenHeader } from "./ScreenHeader.jsx";
import { SellersCard } from "./SellersCard.jsx";
import { sellerView } from "./sellerView.js";
import { SpendingAgainst } from "./SpendingAgainst.jsx";
import { spendingAgainst } from "./spendingAgainst.js";
import { loadStaffNames } from "./staffNames.js";

// rules_global.group_c: the third screen of More details. Owner only, as What sells, with its period picker.
// Open shop only. The sales of the period are read once, for every card that needs them; each card loads apart.
// The first card, who owes you, is about now and has a read of its own.
// Under them (wide: beside the title) the Money spent of the same period as a file (ExportButtons), read and made only when it is asked for.

// Both periods' spending, with the days that name them. Figures that cannot be worked out never take the
// screen down.
function spendingOf(read, before) {
  if (read?.failed || before?.failed) return { failed: true };
  if (!read || !before) return null;
  try {
    return { value: { days: before.value.days, ...spendingAgainst(read.value, before.value.records) } };
  } catch (error) {
    console.error("Could not work out the money spent.", error);
    return { failed: true };
  }
}

// Customers who paid you most, from the same records as the cards below it.
function customersOf(read, names) {
  if (read?.failed || names?.failed) return { failed: true };
  if (!read || !names) return null;
  try {
    return { value: bestCustomers(read.value, names.value) };
  } catch (error) {
    console.error("Could not work out what the customers paid.", error);
    return { failed: true };
  }
}

// Only the id and the name: the phone number of a customer goes no further than this.
const loadCustomerNames = async () => new Map((await db.customers.toArray()).map(({ id, name }) => [id, name]));

// Sales by seller, with the names as My money takes them: the staff list over the kept list.
function sellersOf(read, people, staff) {
  if (read?.failed || people?.failed) return { failed: true };
  if (!read || !people) return null;
  try {
    return {
      value: sellerView(read.value, {
        ownerId: people.value.ownerId,
        names: new Map([...people.value.kept, ...(staff?.value ?? [])]),
        you: t("money.you"),
        anotherPerson: t("money.anotherPerson"),
        notRecorded: t("money.nameNotRecorded")
      })
    };
  } catch (error) {
    console.error("Could not work out the sales by seller.", error);
    return { failed: true };
  }
}

export default function CustomersAndSellers({ params = {}, onBack, onUpdateParams }) {
  const { wide, wideMyMoney, mode } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const period = usePeriodChoice(params);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Hidden until the setting is known to be false, as on 22 and 33: a real amount never flashes.
  const hideSetting = useLiveQuery(loadHideAmounts, [], undefined);
  const { kind, start, end } = period.periodObject;
  // What is owed now has no period: its own read, once, whatever dates are chosen.
  const owed = useRead(shown, "owed", () => loadOwedByAge());
  const records = useRead(shown, `${start}-${end}`, () => getFinancialTransactions({ start, end }));
  // The period before stops at the moment it is read, which is when the records above are read.
  const recordsBefore = useRead(shown, `${kind}-${start}-${end}`, async () => {
    const days = periodBefore(period.periodObject);
    return { days, records: await getFinancialTransactions(days.before) };
  });
  const spending = useMemo(() => spendingOf(records, recordsBefore), [records, recordsBefore]);
  // Names are only read once the screen may be shown. The customers again with each period: one who came with a
  // sync since is in its records.
  const customerNames = useRead(shown, `customers-${start}-${end}`, loadCustomerNames);
  const customers = useMemo(() => customersOf(records, customerNames), [records, customerNames]);
  const people = useRead(shown, "people", async () => ({ ownerId: await currentActorId().catch(() => null), kept: await keptSellerNames() }));
  const staff = useRead(shown, "staff", () => loadStaffNames());
  const lockPin = useRead(shown, "lock-pin", hasLockPin);
  const sellers = useMemo(() => sellersOf(records, people, staff), [records, people, staff]);

  // The period goes with the screen, so leaving it by the Menu or a tab and coming Back shows the same dates.
  const opened = useRef(period.choice);
  useEffect(() => {
    if (period.choice === opened.current) return;
    opened.current = period.choice;
    onUpdateParams({ moneyChoice: period.choice });
  }, [period.choice]);

  // A name, an amount and a date do not fit on one line of half the page: every row then has its facts under the name.
  const oneLine = wide && !wideMyMoney;
  const column = `flex min-w-0 flex-col ${wide ? "gap-4" : "gap-3"}`;
  const exportButtons = shown ? <ExportButtons screen="customers" period={period.periodObject} wide={wide} /> : null;
  return (
    <PosPage wide={wide} rail={mode === "rail"} className={`flex flex-col ${wide ? "gap-4" : "gap-3"}`}>
      <ScreenHeader title={t("details.customers")} onBack={onBack} wide={wide} right={wide ? exportButtons : null} rightWidth={EXPORT_WIDTH_PX} />
      {shown && (
        <>
          <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} inRow={wide} />
          {sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
          {/* Wide (wide_v2 F): two columns of cards under each other, so a short card never stands beside a tall one:
              the two customer cards at the left, the sellers and the spending at the right. */}
          <div data-money-cards="" className={`grid min-w-0 items-start ${wide ? "gap-4" : "gap-3"} ${wideMyMoney ? "grid-cols-2" : "grid-cols-1"}`}>
            <div className={column}>
              <OwedByAge loaded={owed} setting={hideSetting} wide={oneLine} />
              {/* Keyed by the period: another period starts again at the first page. */}
              <BestCustomers key={`${start}-${end}`} loaded={customers} setting={hideSetting} wide={oneLine} />
            </div>
            <div className={column}>
              <SellersCard key={`sellers-${start}-${end}`} loaded={sellers} setting={hideSetting} lockNote={lockPin?.value === true} />
              <SpendingAgainst key={`spending-${start}-${end}`} loaded={spending} now={period.now} setting={hideSetting} />
            </div>
          </div>
          {!wide && exportButtons}
        </>
      )}
    </PosPage>
  );
}
