import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { ColumnRow, ListCard } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";

// rules_global.group_c point 4: the card Customers who paid you most. A name, what they paid in the period and the
// date of their last sale or payment in it, under the name below 1024px (column_headings point 10). No phone number, no bars. The line under the title says who can be
// listed, so it shows whatever the card holds.

const MARK = "customers";

// loaded.value: what bestCustomers gives. setting: the Hide amounts setting, undefined while it is read (then the
// amounts are hidden).
export function BestCustomers({ loaded, setting }) {
  const hidden = setting !== false;
  const { wideMyMoney } = useLayoutContext();
  const { rows, uncountedSales, uncountedRecords } = loaded?.value ?? {};
  return (
    <ListCard
      mark={MARK}
      name="paid-most"
      heading={t("details.paidMost")}
      note={<p data-only-credit="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("details.onlyCredit")}</p>}
      loaded={loaded}
      failed={t("details.loadFailed")}
      empty={rows && !rows.length ? t("details.noPayments") : null}
      above={setting === true && <p data-amounts-hidden="" className="mt-1 text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
      heads={[t("staff.name"), t("kv.paid"), ...(wideMyMoney ? [t("details.lastVisit")] : [])]}
      rows={rows?.map(({ customerId, name, pesewas, lastVisitAt }) => {
        const paid = <Amount pesewas={pesewas} hidden={hidden} />;
        return (
          <ColumnRow
            key={customerId}
            data-customers-row={customerId}
            name={displayName(name)}
            values={wideMyMoney ? [paid, <span className="font-body">{formatDate(lastVisitAt)}</span>] : [paid]}
            below={!wideMyMoney && <span data-last-visit="" className="block text-helper font-body text-[#475569]">{t("details.lastVisit")} <span className="whitespace-nowrap">{formatDate(lastVisitAt)}</span></span>}
          />
        );
      })}
      below={<>
        {uncountedSales > 0 && <p data-uncounted="" className="mt-2 text-[17px] font-body leading-snug">{uncountedSales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncountedSales })}</p>}
        {uncountedRecords > 0 && <p data-uncounted="" className="mt-2 text-[17px] font-body leading-snug">{uncountedRecords === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncountedRecords })}</p>}
      </>}
    />
  );
}
