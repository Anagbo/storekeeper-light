import { useRef, useState } from "react";
import { db } from "../db/db.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { customerLevels } from "../lib/customerLevels.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { useCan } from "../sync/role.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { getHeldPaymentPesewas } from "./paymentAmount.js";
import { priceLevelChoices } from "./priceLevelName.js";
import { chooseSaleCustomer, keepSaleLevel, saleCustomerOf, saleLevelSetBy } from "./saleDraft.js";

// Price levels: a person taken for a credit sale, on 17 (picked) or 34 (New person, Use this person). A level they
// may buy at stays when it was set by hand; one nobody set by hand is asked about when they start at another, for
// every person. A level they may not buy at is asked about with change_sale_price_level, and without it gives way
// to their starting level (design section 13, points 6 and 7). The Sell tile's sheet asks by its own rule (askAbout).
// params: the screen's, for the money already received.
// take(person, then): asks when it has to, and calls then(kept) once the draft is as it will be; kept: the question
// was answered Keep, or money already received kept a level the person may not buy at. question: the dialog while
// it is open, else null.
// A person not saved yet has no id, so taking them leaves the draft with no customer.
export function useSaleLevelQuestion(params) {
  const switches = useCan("change_sale_price_level");
  const [ask, setAsk] = useState(null);
  // What is open, for the answers: a second tap in the same frame finds nothing left to answer.
  const openRef = useRef(null);
  useBackHandler(ask !== null, () => answer(false));

  async function take(customer, then) {
    let active;
    let records;
    try {
      [active, records] = await Promise.all([levelsActive(), db.priceLevels.toArray()]);
    } catch (error) {
      console.error("Could not read the price levels.", error);
      then?.(false);
      return;
    }
    const sale = saleCustomerOf();
    // Already the sale's customer: the level stays as it was answered or chosen by hand.
    if (customer.id && customer.id === sale.customerId) {
      then?.(false);
      return;
    }
    if (sellsAtLevels(active)) {
      const { allowed, start } = customerLevels(customer, records);
      const mine = effectiveLevelId(sale.priceLevelId, records);
      const fits = allowed.includes(mine);
      // Money already received: no question and no new prices, so the total never falls under it.
      const held = getHeldPaymentPesewas(params) > 0;
      if (!fits && held) {
        keepSaleLevel(customer);
        then?.(true);
        return;
      }
      if (!fits && !switches) {
        chooseSaleCustomer(customer, records);
        then?.(false);
        return;
      }
      if (!fits || (start !== mine && saleLevelSetBy() !== "hand" && !held)) {
        const names = priceLevelChoices(active);
        const nameOf = (id) => (names.find((choice) => choice.id === id) ?? names[0]).name;
        askAbout(customer, records, { theirs: nameOf(start), mine: nameOf(mine) }, then);
        return;
      }
    }
    // The level stays. Only a sale that already has a customer changes whose it is.
    if (sale.customerId) keepSaleLevel(customer);
    then?.(false);
  }

  // Puts the question: theirs is the person's level name, mine the sale's. The answer calls then(kept).
  function askAbout(customer, records, { theirs, mine }, then) {
    openRef.current = { customer, records, then };
    setAsk({ person: customer, theirs, mine });
  }

  // The two answers. Use: the person's level, and the cart is priced again. Keep: the person, at the level as it is.
  function answer(use) {
    const open = openRef.current;
    if (!open) return;
    openRef.current = null;
    if (use) chooseSaleCustomer(open.customer, open.records);
    else keepSaleLevel(open.customer);
    setAsk(null);
    open.then?.(!use);
  }

  // rules_global.sheet_no_back: two answers, no Back and no Cancel; Escape and the phone's back are Keep.
  const question = ask && (
    <LeaveDraftDialog
      question={t("sale.useLevelQuestion", { name: displayName(ask.person.name), level: ask.theirs })}
      stayLabel={t("sale.useLevel", { level: ask.theirs })}
      leaveLabel={t("sale.keepLevel", { level: ask.mine })}
      onStay={() => answer(true)}
      onLeave={() => answer(false)}
      onDismiss={() => answer(false)}
      narrowOnWide
    />
  );
  return { take, askAbout, question };
}
