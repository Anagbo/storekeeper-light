import { formatDayMonthRange } from "../lib/formatDate.js";
import { Amount } from "./HiddenAmount.jsx";
import { posText as t } from "./i18n.js";
import { PosCard } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { StripCard, StripTable, StripTotal } from "./Strips.jsx";

// rules_global.analysis_5_6: the two money cards at the top of What sells. No arrow, no percentage, no word
// for more or less and no profit: the amounts stand beside each other, each named in words, and the thin
// bars only repeat them.

const SHOWN = "bg-chart-main";
const BEFORE = "bg-chart-before";

// A card of What sells while its figures are read, and when they cannot be.
export function LoadLine({ loaded, failed }) {
  if (!loaded) return <p role="status" className="mt-2 rounded-xl bg-light-press p-3 text-[17px] font-body">{t("app.loadingScreen")}</p>;
  if (loaded.failed) return <p role="alert" className="mt-2 rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{failed}</p>;
  return null;
}

// setting: the Hide amounts setting, undefined while it is read (then the amounts are hidden, as below).
// uncounted, uncountedPayments: how many sales and payments of debts were left out; a note for each.
// strips: its rows are strips (rules_global.strips), so the card is the tinted one.
function MoneyCard({ strips = false, name, heading, loaded, setting, uncounted, uncountedPayments = 0, children }) {
  const Card = strips ? StripCard : PosCard;
  return (
    <Card {...(strips ? {} : { readOnly: true })} data-money-card={name} className="min-w-0 text-[17px] text-[#0F172A]">
      <CardTitle as="h2">{heading}</CardTitle>
      <LoadLine loaded={loaded} failed={t("whatSells.moneyFailed")} />
      {loaded?.value && (
        <>
          {setting === true && <p data-amounts-hidden="" className="text-helper font-body leading-snug text-[#475569]">{t("money.amountsHidden")}</p>}
          {children}
          {uncounted > 0 && <p data-uncounted="" className="mt-2 font-body leading-snug">{uncounted === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: uncounted })}</p>}
          {uncountedPayments > 0 && <p data-uncounted="" className="mt-2 font-body leading-snug">{uncountedPayments === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: uncountedPayments })}</p>}
        </>
      )}
    </Card>
  );
}

// A name, its amount and a thin bar, drawn by flex shares of whole pesewas against the biggest (as Where the
// money went). Nothing to draw for zero, and no bar with Hide amounts on: it would give the amount away.
export function MoneyLine({ id, name, pesewas, biggest, hidden, colour, bar = true }) {
  return (
    <li data-money-line={id} className="flex min-h-12 min-w-0 flex-col justify-center gap-1 py-1">
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 leading-snug">
        <span className="min-w-0 font-body">{name}</span>{" "}
        <strong className="ml-auto whitespace-nowrap font-amount tabular-nums"><Amount pesewas={pesewas} hidden={hidden} /></strong>
      </span>
      {bar && !hidden && (
        <span aria-hidden="true" data-bar="" className="flex h-2 w-full">
          {pesewas > 0 && <span className={`block h-2 min-w-[2px] rounded-full ${colour}`} style={{ flexGrow: pesewas, flexBasis: 0 }} />}
          <span className="block h-2" style={{ flexGrow: biggest - pesewas, flexBasis: 0 }} />
        </span>
      )}
    </li>
  );
}

// loaded.value: { days, shown, before }: what periodBefore gives, and what salesMoneyOf gives for each side.
export function AgainstBefore({ loaded, now, setting }) {
  const hidden = setting !== false;
  const { days, shown, before } = loaded?.value ?? {};
  const named = (side) => formatDayMonthRange(days[side].from, days[side].to, now);
  return (
    <MoneyCard
      name="before"
      heading={t("whatSells.before")}
      loaded={loaded}
      setting={setting}
      uncounted={shown && shown.uncountedSales + before.uncountedSales}
      uncountedPayments={shown && shown.uncountedPayments + before.uncountedPayments}
    >
      {shown && [["sales", "deliveries.sales"], ["moneyIn", "money.moneyIn"]].map(([figure, label]) => {
        const biggest = Math.max(shown[figure], before[figure]);
        return (
          <div key={figure} data-money-row={figure} className="mt-3 min-w-0">
            <CardTitle tight>{t(label)}</CardTitle>
            <ul className="flex min-w-0 flex-col">
              <MoneyLine id="shown" name={named("shown")} pesewas={shown[figure]} biggest={biggest} hidden={hidden} colour={SHOWN} />
              <MoneyLine id="before" name={named("before")} pesewas={before[figure]} biggest={biggest} hidden={hidden} colour={BEFORE} />
            </ul>
          </div>
        );
      })}
    </MoneyCard>
  );
}

// loaded.value: what salesMoneyOf gives for the period. Cash and MoMo always show, Owe only when there is any.
export function HowSalesWerePaid({ loaded, setting }) {
  const hidden = setting !== false;
  const { mix, uncountedSales } = loaded?.value ?? {};
  const rows = mix ? [["cash", "money.cash"], ["momo", "money.momo"], ["owe", "credit.method.owe"]].filter(([id]) => id !== "owe" || mix.owe > 0) : [];
  const biggest = Math.max(0, ...rows.map(([id]) => mix[id]));
  return (
    <MoneyCard strips name="paid" heading={t("whatSells.howPaid")} loaded={loaded} setting={setting} uncounted={uncountedSales}>
      <StripTable
        columns={[{ id: "method" }, { id: "amount" }]}
        rows={rows.map(([id, label]) => ({
          key: id,
          "data-money-line": id,
          plain: true,
          cells: { method: t(label), amount: <Amount pesewas={mix[id]} hidden={hidden} /> },
          bar: hidden ? null : { value: mix[id], biggest, colour: SHOWN }
        }))}
      />
      {mix && <StripTotal data-money-total="" label={t("money.total")}><Amount pesewas={mix.total} hidden={hidden} /></StripTotal>}
    </MoneyCard>
  );
}
