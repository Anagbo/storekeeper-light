import { useEffect, useRef, useState } from "react";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { OtherDatesSheet, PeriodChoice, usePeriodChoice } from "./MyMoneyDates.jsx";
import { useClosesForOtherSeller } from "./otherSeller.js";
import { PosBackButton, PosPage } from "./PosComponents.jsx";

// rules_global.group_c point 1: the third screen of More details. Owner only, as What sells, with its period
// picker. Open shop only.

export default function CustomersAndSellers({ params = {}, onBack, onUpdateParams }) {
  const { wide, wideMyMoney } = useLayoutContext();
  const shown = useClosesForOtherSeller(onBack);
  const period = usePeriodChoice(params);
  const [sheetOpen, setSheetOpen] = useState(false);

  // The period goes with the screen, so leaving it by the Menu or a tab and coming Back shows the same dates.
  const opened = useRef(period.choice);
  useEffect(() => {
    if (period.choice === opened.current) return;
    opened.current = period.choice;
    onUpdateParams({ moneyChoice: period.choice });
  }, [period.choice]);

  return (
    <PosPage className="flex flex-col gap-3">
      <div data-screen-header="" className="flex items-center gap-3">
        <PosBackButton onClick={onBack} />
        <h1 className="min-w-0 text-2xl font-title leading-tight">{t("details.customers")}</h1>
      </div>
      {shown && <PeriodChoice period={period} onOtherDates={() => setSheetOpen(true)} className={wide ? "w-full max-w-[420px]" : ""} />}
      {shown && sheetOpen && <OtherDatesSheet wide={wideMyMoney} onChoose={(kind, custom) => { setSheetOpen(false); period.chooseRange(kind, custom); }} onClose={() => setSheetOpen(false)} />}
    </PosPage>
  );
}
