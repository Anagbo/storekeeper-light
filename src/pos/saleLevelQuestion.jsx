import { useRef, useState } from "react";
import { db } from "../db/db.js";
import { levelsActive, sellsAtLevels } from "../db/priceLevels.js";
import { customerLevels, mayBuyAt, ownLinesOutside } from "../lib/customerLevels.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { useCan } from "../sync/role.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./startTexts.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { getHeldPaymentPesewas } from "./paymentAmount.js";
import { priceLevelChoices } from "./priceLevelName.js";
import { chooseSaleCustomer, keepSaleLevel, saleCustomerOf, saleLevelSetBy, saleLineLevelsOf, setLineLevels } from "./saleDraft.js";

// The words and the work of one question. start: the person's starting level; mine: the sale's. moveSale: the sale's
// level is asked about. lines: the items whose own level is. With only lines asked about, Keep is about them and names
// the first one's level. names: the shop's level choices (priceLevelChoices).
export function levelQuestion(names, records, { start, mine, moveSale, lines }) {
  const nameOf = (id) => (names.find((choice) => choice.id === id) ?? names[0]).name;
  const kept = moveSale ? mine : effectiveLevelId(saleLineLevelsOf()[lines[0]], records);
  return { theirs: nameOf(start), mine: nameOf(kept), moveSale, lines };
}

// Price levels: a person taken for a credit sale, on 17 (picked) or 34 (New person, Use this person). A level they
// may buy at stays when it was set by hand; one nobody set by hand is asked about when they start at another, for
// every person. A level they may not buy at is asked about with change_sale_price_level, and without it gives way
// to their starting level (design section 13, points 6 and 7). The Sell tile's sheet asks by its own rule (askAbout).
// Lines at a level of their own (section 13, point 8) that the person may not buy at are asked about too, also when
// only they are outside; without change_sale_price_level they follow the sale again without a word. Money already
// received: no line changes.
// params: the screen's, for the money already received.
// take(person, then): asks when it has to, and calls then(kept) once the draft is as it will be; kept: the question
// was answered Keep, or money already received kept a level the person may not buy at. question: the dialog while
// it is open, else null.
// A person not saved yet has no id, so taking them leaves the draft with no customer.
// askTap: the other order, a level tapped after the customer (on the Sell sheet or on a line).
export function useSaleLevelQuestion(params) {
  const switches = useCan("change_sale_price_level");
  const [ask, setAsk] = useState(null);
  // What is open, for the answers: a second tap in the same frame finds nothing left to answer.
  const openRef = useRef(null);
  useBackHandler(ask !== null, () => dismiss());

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
      const { start } = customerLevels(customer, records);
      const mine = effectiveLevelId(sale.priceLevelId, records);
      const fits = mayBuyAt(customer, mine, records);
      // Money already received: no question and no new prices, so the total never falls under it.
      const held = getHeldPaymentPesewas(params) > 0;
      const outside = held ? [] : ownLinesOutside(saleLineLevelsOf(), customer, records);
      if (!switches) setLineLevels(outside, undefined);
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
      const moveSale = !fits || (start !== mine && saleLevelSetBy() !== "hand" && !held);
      const lines = switches ? outside : [];
      if (moveSale || lines.length) {
        askAbout(customer, records, levelQuestion(priceLevelChoices(active), records, { start, mine, moveSale, lines }), then);
        return;
      }
    }
    // The level stays. Only a sale that already has a customer changes whose it is.
    if (sale.customerId) keepSaleLevel(customer);
    then?.(false);
  }

  // Puts the question (levelQuestion). The answer calls then(kept).
  function askAbout(customer, records, { theirs, mine, moveSale, lines }, then) {
    openRef.current = { customer, records, moveSale, lines, then };
    setAsk({ person: customer, theirs, mine });
  }

  // A level tapped that the sale's customer may not buy at. Nothing has changed yet. Use takes their starting level,
  // Keep the level tapped, and Escape or the phone's back change nothing. No answer is remembered: the next such tap
  // asks again. names: the shop's level choices; tapped: one of them; apply(level): put the sale or the line there.
  function askTap(customer, records, names, tapped, apply) {
    const { start } = customerLevels(customer, records);
    const theirs = names.find((choice) => choice.id === start) ?? names[0];
    openRef.current = { tap: { theirs, tapped, apply } };
    setAsk({ person: customer, theirs: theirs.name, mine: tapped.name });
  }

  // Escape, the dim area, the phone's back: on a tapped level nothing happens; on a person just chosen it is Keep.
  function dismiss() {
    if (!openRef.current?.tap) {
      answer(false);
      return;
    }
    openRef.current = null;
    setAsk(null);
  }

  // The two answers. Use: what the person may not buy at moves to their starting level, and the cart is priced again.
  // Keep: the person, with every level as it is.
  function answer(use) {
    const open = openRef.current;
    if (!open) return;
    openRef.current = null;
    if (open.tap) {
      setAsk(null);
      open.tap.apply(use ? open.tap.theirs : open.tap.tapped, use);
      return;
    }
    if (use && open.moveSale) chooseSaleCustomer(open.customer, open.records);
    else keepSaleLevel(open.customer);
    if (use) {
      // A line goes back to following the sale; where the sale stays at another level than theirs, it takes theirs.
      const { start } = customerLevels(open.customer, open.records);
      const follows = effectiveLevelId(saleCustomerOf().priceLevelId, open.records) === start;
      setLineLevels(open.lines, follows ? undefined : start);
    }
    setAsk(null);
    open.then?.(!use);
  }

  // rules_global.sheet_no_back: two answers, no Back and no Cancel; Escape and the phone's back are dismiss().
  const question = ask && (
    <LeaveDraftDialog
      question={t("sale.useLevelQuestion", { name: displayName(ask.person.name), level: ask.theirs })}
      stayLabel={t("sale.useLevel", { level: ask.theirs })}
      leaveLabel={t("sale.keepLevel", { level: ask.mine })}
      onStay={() => answer(true)}
      onLeave={() => answer(false)}
      onDismiss={dismiss}
      narrowOnWide
    />
  );
  return { take, askAbout, askTap, question };
}
