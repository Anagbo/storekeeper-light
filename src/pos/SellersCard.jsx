import { displayName } from "../lib/displayName.js";
import { ColumnRow, ColumnRows, ColumnTable } from "./DetailsList.jsx";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import { PosCard } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { LoadLine } from "./WhatSellsMoney.jsx";

// rules_global.group_c point 3: the card Sales by seller. Names, how many sales, what they came to, and what was
// undone. No profit, no cost, no Total and no word that judges a seller. Drawn only for two or more names.

// loaded.value: what sellerView gives. setting: the Hide amounts setting, undefined while it is read (then the
// amounts are hidden). lockNote: a lock PIN is set on this phone.
export function SellersCard({ loaded, setting, lockNote }) {
  const hidden = setting !== false;
  const { rows, nameCount, uncountedSales, uncountedRecords } = loaded?.value ?? {};
  if (loaded?.value && nameCount < 2) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <PosCard readOnly data-money-card="sellers" className="min-w-0 text-[17px] text-[#0F172A]">
        <CardTitle as="h2">{t("money.salesBySeller")}</CardTitle>
        <LoadLine loaded={loaded} failed={t("details.loadFailed")} />
        {loaded?.value && <>
          {setting === true && <p data-amounts-hidden="" className="text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
          <LimitedList rows={rows} rowSelector="[data-seller-row]">{(shownRows) => (
          <ColumnTable heads={[t("details.seller"), t("deliveries.sales"), t("expense.amount")]}>
            <ColumnRows>
              {shownRows.map((row) => {
                const id = row.sellerId ?? row.group;
                return (
                  <ColumnRow
                    key={id}
                    data-seller-row={id}
                    name={row.group ? row.name : displayName(row.name)}
                    values={[row.count, <Amount pesewas={row.pesewas} hidden={hidden} />]}
                    below={<>
                      {row.undoneSales > 0 && <span data-seller-fact="" className="block font-body">{t("details.undoneSales", { n: row.undoneSales })}</span>}
                      {row.undonePayments > 0 && <span data-seller-fact="" className="block font-body">{t("details.undonePayments", { n: row.undonePayments })}</span>}
                    </>}
                  />
                );
              })}
            </ColumnRows>
          </ColumnTable>
          )}</LimitedList>
        </>}
        {uncountedSales > 0 && <p data-uncounted="" className="mt-2 font-body leading-snug">{uncountedSales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncountedSales })}</p>}
        {uncountedRecords > 0 && <p data-uncounted="" className="mt-2 font-body leading-snug">{uncountedRecords === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncountedRecords })}</p>}
      </PosCard>
      {lockNote && loaded?.value && <p data-locked-note="" className="px-1 text-helper font-body leading-snug text-[#475569]">{t("details.lockedNote")}</p>}
    </div>
  );
}
