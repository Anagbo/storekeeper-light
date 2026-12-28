import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { upsertCustomer } from "../db/customers.js";
import { displayName } from "../lib/displayName.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { useCan } from "../sync/role.js";
import { useBackBlock } from "./browserBack.js";
import CustomerPicker, { useCreditCustomers } from "./CustomerPicker.jsx";
import { NewPerson } from "./CreditScreens.jsx";
import { posText as t } from "./i18n.js";
import { LockSheet } from "./OwnerLock.jsx";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { chooseSaleCustomer, chooseSaleLevel, keepSaleLevel, removeSaleCustomer, saleCustomerOf, saleLevelSetBy } from "./saleDraft.js";
import { SheetHeader } from "./ScreenHeader.jsx";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { useWideDialogs } from "./WideDialog.jsx";

// The sheet of the Sell customer tile (price levels design, sections 10 and 11; wide: the same in a dialog). At the
// top, only with change_sale_price_level, the levels; below them the customer picker of 17, with a way to remove the
// customer. A customer brings their level and closes it; a level changes only the level and it stays open.

// sale: useSaleCustomer(). onChosen: a customer was chosen, with the words to announce. onAsk(customer, { theirs,
// mine }): one chosen at another level than the one set by hand; the tile asks. onClose: the X, the dim area, Escape
// (the phone's Back is the tile's).
export default function CustomerSheet({ sale, onChosen, onAsk, onClose }) {
  const wide = useWideDialogs();
  const switches = useCan("change_sale_price_level");
  const picker = useCreditCustomers();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState("");
  const closeRef = useRef(null);
  useBackBlock(saving);
  // The phone sheet takes focus on its X; the wide dialog places it itself (autoFocus on the first level).
  useEffect(() => { if (!wide) closeRef.current?.focus?.(); }, []);

  function choose(customer) {
    // The sale's own customer tapped again (the way out after a level, which keeps the sheet open): nothing changes,
    // as on 17. Their level must not come back over one chosen by hand.
    if (customer.id === saleCustomerOf().customerId) {
      onClose();
      return;
    }
    const id = effectiveLevelId(customer.priceLevelId, sale.records);
    const level = sale.choices.find((choice) => choice.id === id) ?? sale.choices[0];
    const name = displayName(customer.name);
    // A level set by hand is not changed without asking: the tile closes the sheet and puts the question. The person
    // is the sale's at once, at the level as it is, so leaving the question any way is Keep.
    if (level.id !== sale.level.id && saleLevelSetBy() === "hand") {
      keepSaleLevel(customer);
      onAsk(customer, { theirs: level.name, mine: sale.level.name });
      return;
    }
    chooseSaleCustomer(customer, sale.records);
    onChosen(t("sale.sellingFor", { level: level.name, name }));
  }

  // New person's Save: a person already known is chosen as they are; a new one is saved first.
  async function saveNew(person, isNew) {
    if (!isNew) {
      choose(person);
      return;
    }
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      choose(await upsertCustomer(person));
    } catch (error) {
      console.error("Could not save the new customer.", error);
      setFailed(true);
      setSaving(false);
    }
  }

  const levels = switches && (
    <div role="group" aria-label={t("sale.sellingAt", { level: sale.level.name })} data-sale-levels="" className="flex flex-col gap-2">
      {sale.choices.map((choice, index) => {
        const on = choice.id === sale.level.id;
        return (
          <button
            key={choice.id ?? "base"}
            type="button"
            data-sale-level={choice.id ?? "base"}
            aria-pressed={on}
            autoFocus={wide && index === 0}
            onClick={() => { chooseSaleLevel(choice.id); setSaid(t("sale.sellingAt", { level: choice.name })); }}
            // Wide: a name on two lines still fits the 56px row of the narrow column.
            className={`flex min-h-14 w-full min-w-0 items-center justify-between gap-3 rounded-2xl border-2 px-3 ${wide ? "leading-snug" : "py-2"} text-left text-[18px] font-name text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${on ? SELECTED_TILE_COLOURS : "border-edge bg-white"}`}
          >
            <span className="min-w-0 break-words">{choice.name}</span>
            {on && <Check size={22} aria-hidden="true" className="shrink-0 text-primary" />}
          </button>
        );
      })}
    </div>
  );
  const remove = sale.customerId && (
    <PosSecondaryButton type="button" data-remove-customer="" onClick={removeSaleCustomer}
      className={wide ? "min-w-40 max-w-60 break-words border-2! px-3 text-[17px] text-[#0F172A]!" : "min-h-12 w-full break-words px-3 text-[17px]"}>
      {t("sellItems.remove", { name: sale.name })}
    </PosSecondaryButton>
  );
  const picking = (
    <CustomerPicker picker={picker} query={query} onQuery={setQuery} selectedId={sale.customerId} pinnedId={sale.customerId} levels={sale.records} onSelect={choose} onNew={() => setAdding(true)} compact={wide}
      fill={wide} underSearch={wide && remove ? <div className="flex shrink-0 justify-end">{remove}</div> : null} />
  );

  return (
    // Wide with the level rows: two columns need the large dialog; New person's form keeps the usual one.
    <LockSheet titleId="customer-sheet-title" mark="data-customer-sheet" size={switches && !adding ? "large" : undefined} onClose={() => { if (!saving) onClose(); }}>
      <div data-customer-sheet-body="" className="flex min-w-0 flex-col gap-3">
        <SheetHeader title={t(adding ? "credit.newPerson" : "sale.customer")} titleId="customer-sheet-title" onClose={onClose} closeLabel={t("collect.close")} closeRef={closeRef} closeProps={{ disabled: saving }} />
        {adding ? (
          <>
            <NewPerson params={{}} onPick={saveNew} busy={saving} />
            {failed && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{t("contact.saveFailed")}</p>}
          </>
        ) : wide ? (
          // One height, so the dialog does not move as the search narrows the people; each column scrolls inside.
          <div data-customer-columns="" className={`-mx-1 grid h-[440px] max-h-[calc(100dvh-160px)] shrink-0 grid-rows-[minmax(0,1fr)] gap-4 ${switches ? "grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "grid-cols-1"}`}>
            {switches && <div data-customer-levels-column="" className="min-h-0 overflow-y-auto p-1">{levels}</div>}
            <div data-customer-people-column="" className="flex min-h-0 min-w-0 flex-col gap-3 p-1">{picking}</div>
          </div>
        ) : (
          <>
            {levels}
            {remove}
            {picking}
          </>
        )}
        <p className="sr-only" role="status" aria-live="polite" data-level-said="">{said}</p>
      </div>
    </LockSheet>
  );
}
