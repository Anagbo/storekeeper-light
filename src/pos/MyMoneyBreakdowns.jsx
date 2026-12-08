import { posText as t } from "./i18n.js";
import { Amount } from "./HiddenAmount.jsx";
import { displayName } from "../lib/displayName.js";
import { getShopState } from "../db/shopState.js";
import { getAuthState, listStaff } from "../sync/auth.js";

// Sales by seller: the names of the shop's staff accounts, asked from the server when the screen opens
// (staff_and_phones: nothing is kept). Not signed in, offline or refused: no names (the rows of those
// sellers go on Name not recorded).
export async function loadStaffNames() {
  const { shopId } = getShopState();
  if (getAuthState().state !== "signedIn" || !shopId) return new Map();
  const staff = await listStaff(shopId);
  return new Map((Array.isArray(staff) ? staff : [])
    .filter((person) => typeof person?.userId === "string" && typeof person.name === "string")
    .map((person) => [person.userId, person.name]));
}

// Wiring 33 MY MONEY 2 (7 Dec 2026): the sections under the existing cards. White cards with the same
// thin border as Money in and Money spent; the Total row is the figure already on the screen.

const PHONE_CARD = "min-w-0 rounded-[18px] border-2 border-slate-300 bg-white px-3.5 py-3";
const WIDE_CARD = "min-w-0 rounded-[18px] border-2 border-slate-300 bg-white p-6";
const HELPER = "text-[15px] font-body leading-snug text-[#475569]";

function Heading({ children, wide, order = true }) {
  return (
    <div className="flex min-w-0 flex-col">
      <h2 className={wide ? "text-[18px] font-name leading-snug text-[#0F172A]" : "text-base font-name sm:text-lg"}>{children}</h2>
      {order && <p className={HELPER}>{t("money.biggestFirst")}</p>}
    </div>
  );
}

function rowText(wide) {
  return wide ? "text-[18px]" : "text-base sm:text-lg";
}

function TotalRow({ pesewas, hidden, wide, ...rest }) {
  return (
    <p {...rest} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 border-t-2 border-slate-300 pt-1 ${rowText(wide)}`}>
      <span className="min-w-0 font-name">{t("money.total")}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={pesewas} /></strong>
    </p>
  );
}

// SALES BY SELLER: one compact row per seller (name, number of sales, amount sold), biggest first, Name
// not recorded last; the Total is the Sales figure of the profit card. Hide amounts hides only the money.
export function SalesBySeller({ breakdown, hidden, wide = false, className = "" }) {
  return (
    <section data-card="sales-by-seller" className={`flex flex-col gap-1 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <Heading wide={wide}>{t("money.salesBySeller")}</Heading>
      <ul className="flex min-w-0 flex-col">
        {breakdown.rows.map((row) => (
          <li key={row.sellerId ?? "not-recorded"} data-seller-row={row.notRecorded ? "not-recorded" : row.sellerId} className={`flex min-h-12 min-w-0 items-center justify-between gap-3 py-1 ${rowText(wide)}`}>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className={`min-w-0 break-words ${row.notRecorded ? "font-body text-[#475569]" : "font-name"}`}>{row.notRecorded ? row.name : displayName(row.name)}</span>
              <span data-sales-count="" className={HELPER}>{row.count === 1 ? t("money.salesCountOne") : t("money.salesCount", { n: row.count })}</span>
            </span>
            <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
          </li>
        ))}
      </ul>
      <TotalRow data-row="sales-total" pesewas={breakdown.total} hidden={hidden} wide={wide} />
    </section>
  );
}

// WHERE THE MONEY WENT: one row per category with spending, biggest first; a thin bar (8px, #92400E)
// scaled to the biggest row, never under 2px; rows 48px or taller; the Total is Money spent. No
// percentages. With Hide amounts on: dots and no bars, and one grey line in their place.
export function WhereMoneyWent({ spending, hidden, wide = false, className = "" }) {
  const rows = spending?.rows ?? [];
  const biggest = rows.reduce((max, row) => Math.max(max, row.pesewas), 0);
  return (
    <section data-card="where-money-went" className={`flex flex-col gap-1 ${wide ? WIDE_CARD : PHONE_CARD} ${className}`}>
      <Heading wide={wide} order={rows.length > 0}>{t("money.whereMoneyWent")}</Heading>
      {rows.length === 0 ? (
        <p data-nothing-spent="" className={`${rowText(wide)} font-body text-[#475569]`}>{t("money.noMoneySpent")}</p>
      ) : (
        <>
          {hidden && <p data-amounts-hidden="" className={`${HELPER}`}>{t("money.amountsHidden")}</p>}
          <ul className="flex min-w-0 flex-col">
            {rows.map((row) => (
              <li key={row.category} data-spent-row={row.category} className="flex min-h-12 min-w-0 flex-col justify-center gap-1 py-1">
                <span className={`flex min-w-0 items-baseline justify-between gap-3 ${rowText(wide)}`}>
                  <span className="min-w-0 break-words font-body">{t(`expense.category.${row.category}`)}</span>
                  <strong className="shrink-0 whitespace-nowrap font-amount"><Amount hidden={hidden} pesewas={row.pesewas} /></strong>
                </span>
                {!hidden && (
                  // Scaled to the biggest row by flex shares of whole pesewas (no percentages): the bar
                  // takes row.pesewas parts of the line and the rest biggest − row.pesewas; never under 2px.
                  <span aria-hidden="true" data-bar="" className="flex h-2 w-full">
                    <span className="block h-2 min-w-[2px] rounded-full bg-[#92400E]" style={{ flexGrow: row.pesewas, flexBasis: 0 }} />
                    <span className="block h-2" style={{ flexGrow: biggest - row.pesewas, flexBasis: 0 }} />
                  </span>
                )}
              </li>
            ))}
          </ul>
          <TotalRow data-row="spent-total" pesewas={spending.total} hidden={hidden} wide={wide} />
        </>
      )}
    </section>
  );
}
