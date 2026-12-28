import { useLiveQuery } from "dexie-react-hooks";
import { UserRound } from "lucide-react";
import { db } from "../db/db.js";
import { isDeleted } from "../db/envelope.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { loadKnownCustomers } from "./duplicatePerson.js";
import { posText as t } from "./i18n.js";
import { priceLevelChoices } from "./priceLevelName.js";
import { saleCustomerOf, useSaleDraft } from "./saleDraft.js";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { PriceLevelTag } from "./Strips.jsx";

// Price levels on Sell (design sections 10 and 11): in a shop with two or more levels, one tile with the customer
// of the sale and its price level, on 20 under Items | Amount and on wide at the top of This sale. The whole tile
// is one button; the level tag is words in it. A shop with one level has no tile.

// The levels and the person of the draft, or null in a shop with one level. A person who is only on an older debt
// (no customer record) is found as the Owe screen finds them.
async function loadSaleCustomer(customerId) {
  const active = await levelsActive();
  if (!sellsAtLevels(active)) return null;
  const records = await db.priceLevels.toArray();
  let customer = null;
  if (customerId) {
    customer = await db.customers.get(customerId) ?? (await loadKnownCustomers()).find((person) => person.id === customerId) ?? null;
    if (customer && isDeleted(customer)) customer = null;
  }
  return { choices: priceLevelChoices(active), records, customer };
}

// What the tile and the sheet show: null while there is nothing to draw.
export function useSaleCustomer() {
  const { customerId, priceLevelId } = saleCustomerOf(useSaleDraft());
  const found = useLiveQuery(() => loadSaleCustomer(customerId), [customerId]);
  if (!found?.choices) return null;
  const { choices, records, customer } = found;
  const id = effectiveLevelId(priceLevelId, records);
  const level = choices.find((choice) => choice.id === id) ?? choices[0];
  // An answer still of the person before is not shown as this one.
  const person = customerId && customer?.id === customerId ? customer : null;
  return { customerId: person ? customerId : null, name: person ? displayName(person.name) : "", level, isBase: level === choices[0], choices, records };
}

// The tile's accessible name, all of it: the customer word, the name when one is chosen, and the level.
export const customerTileName = ({ name, level }) => `${t("sale.customer")}${name ? ` ${name}` : ""}, ${t("sale.sellingAt", { level: level.name })}`;

export default function CustomerTile() {
  const sale = useSaleCustomer();
  if (!sale) return null;
  return (
    <button
      type="button"
      data-customer-tile=""
      data-level-look={sale.isBase ? "base" : "other"}
      aria-haspopup="dialog"
      aria-label={customerTileName(sale)}
      className={`flex h-12 w-full min-w-0 shrink-0 items-center gap-2 rounded-[14px] border-2 pl-3 pr-2 text-left text-[17px] font-name text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${sale.isBase ? "border-edge bg-white" : SELECTED_TILE_COLOURS}`}
    >
      <UserRound size={20} aria-hidden="true" className="shrink-0" />
      <span data-tile-customer="" className="min-w-0 flex-1 truncate">{sale.name || t("sale.customer")}</span>
      <PriceLevelTag name={sale.level.name} selected={!sale.isBase} className="shrink-0" />
    </button>
  );
}
