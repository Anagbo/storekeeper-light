import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { UserRound } from "lucide-react";
import { db } from "../db/db.js";
import { useBackHandler } from "./browserBack.js";
import { isDeleted } from "../db/envelope.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { loadKnownCustomers } from "./duplicatePerson.js";
import { posText as t } from "./i18n.js";
import { useLazyPart } from "./lazyScreens.jsx";
import { priceLevelChoices } from "./priceLevelName.js";
import { chooseSaleCustomer, chooseSaleLevel, saleCustomerOf, useSaleDraft } from "./saleDraft.js";
import { useSaleLevelQuestion } from "./saleLevelQuestion.jsx";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { PriceLevelTag } from "./Strips.jsx";

// Price levels on Sell (design sections 10 and 11): in a shop with two or more levels, one tile with the customer
// of the sale and its price level, on 20 under Items | Amount and on wide at the top of This sale. The whole tile
// is one button; the level tag is words in it. A shop with one level has no tile.

// The levels of the shop, or null in a shop with one level.
async function loadSaleLevels() {
  const active = await levelsActive();
  if (!sellsAtLevels(active)) return null;
  return { choices: priceLevelChoices(active), records: await db.priceLevels.toArray() };
}

// The person of the draft. One who is only on an older debt (no customer record) is found as the Owe screen finds them.
async function loadSaleCustomer(customerId) {
  if (!customerId) return null;
  const customer = await db.customers.get(customerId) ?? (await loadKnownCustomers()).find((person) => person.id === customerId);
  return customer && !isDeleted(customer) ? customer : null;
}

// What the tile and the sheet show: null while there is nothing to draw. Two queries, so that another customer
// never blanks the levels (and with them the open sheet).
export function useSaleCustomer() {
  const { customerId, priceLevelId } = saleCustomerOf(useSaleDraft());
  const levels = useLiveQuery(loadSaleLevels, []);
  const found = useLiveQuery(() => loadSaleCustomer(customerId), [customerId]);
  if (!levels?.choices) return null;
  const { choices, records } = levels;
  const id = effectiveLevelId(priceLevelId, records);
  const level = choices.find((choice) => choice.id === id) ?? choices[0];
  // An answer still of the person before is not shown as this one.
  const person = customerId && found?.id === customerId ? found : null;
  return { customerId: person ? customerId : null, customer: person, name: person ? displayName(person.name) : "", level, isBase: level === choices[0], choices, records };
}

// The tile's accessible name, all of it: the customer word, the name when one is chosen, and the level.
export const customerTileName = ({ name, level }) => `${t("sale.customer")}${name ? ` ${name}` : ""}, ${t("sale.sellingAt", { level: level.name })}`;

// onOpenChange: told while the sheet is open (wide D9 takes no Enter for Done then).
export default function CustomerTile({ onOpenChange }) {
  const sale = useSaleCustomer();
  const [open, setOpen] = useState(false);
  // What a choice of customer says once the sheet is closed (screen readers only).
  const [said, setSaid] = useState("");
  const tileRef = useRef(null);
  const wasOpen = useRef(false);
  const showing = open && Boolean(sale);
  // The question after the sheet, with the person on the tile behind it. Its own Back handler is Keep.
  const level = useSaleLevelQuestion();
  const covered = showing || Boolean(level.question);
  // The sheet has one history entry: the phone's Back closes it.
  useBackHandler(showing, () => setOpen(false));
  // rules_global.chunk_room: the sheet is not needed before Sell, so its file is asked for when it is first opened.
  // rules_global.small_fixes_221: one that does not arrive is said under the tile. The browser may keep a failed file
  // for as long as the page is open, so the advice is to close the app. Closed here, the next tap asks again.
  const [failed, setFailed] = useState(false);
  const CustomerSheet = useLazyPart("credit", "CustomerSheet", showing, () => { setOpen(false); setFailed(true); });
  useEffect(() => {
    if (wasOpen.current && !covered) tileRef.current?.focus?.({ preventScroll: true });
    wasOpen.current = covered;
    onOpenChange?.(covered);
  }, [covered]);

  // words: what the choice says already ("" when the question decides it).
  function ask(customer, question, words) {
    setSaid(words);
    setOpen(false);
    level.askAbout(customer, sale.records, question, (kept) => {
      if (!kept && question.moveSale) setSaid(t("sale.sellingFor", { level: question.theirs, name: displayName(customer.name) }));
    });
  }
  // A level tapped that the sale's customer may not buy at: the sheet closes, and nothing moves until it is answered.
  function askLevel(choice) {
    const customer = sale.customer;
    setSaid("");
    setOpen(false);
    level.askTap(customer, sale.records, sale.choices, choice, (taken, use) => {
      if (use) chooseSaleCustomer(customer, sale.records);
      else chooseSaleLevel(taken.id);
      setSaid(t("sale.sellingAt", { level: taken.name }));
    });
  }
  if (!sale) return null;
  return (
    <>
      <button
        ref={tileRef}
        type="button"
        data-customer-tile=""
        data-level-look={sale.isBase ? "base" : "other"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={customerTileName(sale)}
        onClick={() => { setSaid(""); setFailed(false); setOpen(true); }}
        className={`flex h-12 w-full min-w-0 shrink-0 items-center gap-2 rounded-[14px] border-2 pl-3 pr-2 text-left text-[17px] font-name text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${sale.isBase ? "border-edge bg-white" : SELECTED_TILE_COLOURS}`}
      >
        <UserRound size={20} aria-hidden="true" className="shrink-0" />
        <span data-tile-customer="" className="min-w-0 flex-1 truncate">{sale.name || t("sale.customer")}</span>
        <PriceLevelTag name={sale.level.name} selected={!sale.isBase} className="shrink-0" />
      </button>
      <p className="sr-only" role="status" aria-live="polite" data-sale-said="">{said}</p>
      {failed && <p role="alert" data-customer-failed="" className="shrink-0 rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{t("sale.customerListFailed")}</p>}
      {CustomerSheet && (
        // A field of the sheet is not Sell's own: its focus stays here, so Sell hides nothing for it.
        <div className="contents" onFocus={(event) => event.stopPropagation()} onBlur={(event) => event.stopPropagation()}>
          <CustomerSheet sale={sale} onClose={() => setOpen(false)} onChosen={(words) => { setSaid(words); setOpen(false); }} onAsk={ask} onLevel={askLevel} />
        </div>
      )}
      {level.question && (
        <div className="contents" onFocus={(event) => event.stopPropagation()} onBlur={(event) => event.stopPropagation()}>{level.question}</div>
      )}
    </>
  );
}
