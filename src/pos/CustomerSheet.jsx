import { useContext, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { db } from "../db/db.js";
import { upsertCustomer } from "../db/customers.js";
import { customerLevels, mayBuyAt, ownLinesOutside } from "../lib/customerLevels.js";
import { displayName } from "../lib/displayName.js";
import { useCan } from "../sync/role.js";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { CustomerContactForm } from "./CustomerContactEditor.jsx";
import CustomerPicker, { useCreditCustomers } from "./CustomerPicker.jsx";
import { NewPerson } from "./CreditScreens.jsx";
import { posText as t } from "./i18n.js";
import { LockSheet } from "./OwnerLock.jsx";
import { PosSecondaryButton } from "./PosComponents.jsx";
import { chooseSaleCustomer, chooseSaleLevel, keepSaleLevel, removeSaleCustomer, saleCustomerOf, saleLevelSetBy, saleLineLevelsOf, SaleMoneyContext, setLineLevels, sheetChoiceRule } from "./saleDraft.js";
import { levelQuestion } from "./saleLevelQuestion.jsx";
import { withSaveModule } from "./saveModules.js";
import { SheetHeader } from "./ScreenHeader.jsx";
import { SELECTED_TILE_COLOURS } from "./SellItemsParts.jsx";
import { SECONDARY_DISABLED } from "./softTile.js";
import { useWideDialogs } from "./WideDialog.jsx";

// The sheet of the Sell customer tile (price levels design, sections 10, 11 and 13; wide: the same in a dialog). At
// the top the levels: all of them with change_sale_price_level, else the base and the customer's own, and none when
// there is nothing to choose. Below them the customer picker of 17, with a way to edit or remove the customer. A
// customer brings their level and closes it; a level changes only the level and it stays open.

// sale: useSaleCustomer(). onChosen: a customer was chosen, with the words to announce. onAsk(customer, question,
// words): one chosen who may not buy at the level set by hand, or at a line's own level; the tile asks
// (levelQuestion) and announces the words. onLevel(choice): a level tapped that the sale's customer may not buy at;
// the tile asks. onClose: the X, the dim area, Escape (the phone's Back is the tile's).
export default function CustomerSheet({ sale, onChosen, onAsk, onLevel, onClose }) {
  const wide = useWideDialogs();
  const switches = useCan("change_sale_price_level");
  const edits = useCan("manage_customers");
  // Money taken or entered for this sale: the prices and the level stay, for everyone.
  const held = useContext(SaleMoneyContext);
  const picker = useCreditCustomers();
  const [editing, setEditing] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const editOpener = useRef(null);
  const editCloseRef = useRef(null);
  const wasEditing = useRef(false);
  useBackHandler(editing, () => { if (!editBusy) setEditing(false); });
  // The phone form takes the focus on its X (the wide dialog places it itself). Closed, the focus goes back to Edit
  // contact: with the sheet's dialog still open, WideDialog leaves that to us.
  useEffect(() => {
    if (editing && !wide) editCloseRef.current?.focus?.();
    else if (!editing && wasEditing.current) editOpener.current?.focus?.({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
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
    const { start } = customerLevels(customer, sale.records);
    const level = choiceOf(start);
    const name = displayName(customer.name);
    const rule = sheetChoiceRule({ fits: mayBuyAt(customer, sale.level.id, sale.records), setBy: saleLevelSetBy(), hadCustomer: Boolean(saleCustomerOf().customerId), switches, held });
    // Lines at a level of their own this person may not buy at (section 13, point 8): without the capability they
    // follow the sale again at once; with it they are asked about. While money is held, nothing moves.
    const outside = held ? [] : ownLinesOutside(saleLineLevelsOf(), customer, sale.records);
    if (!switches) setLineLevels(outside, undefined);
    const lines = switches ? outside : [];
    const moveSale = rule === "ask";
    const question = moveSale || lines.length ? levelQuestion(sale.choices, sale.records, { start, mine: sale.level.id, moveSale, lines }) : null;
    // The person is the sale's at once: at their start, or else at the level as it is, so leaving the question any way
    // is Keep. A level set by hand that they may not buy at is not changed without asking: the tile closes the sheet
    // and puts the question.
    if (rule === "start") chooseSaleCustomer(customer, sale.records);
    else keepSaleLevel(customer);
    const words = moveSale ? "" : t("sale.sellingFor", { level: rule === "start" ? level.name : sale.level.name, name });
    if (question) onAsk(customer, question, words);
    else onChosen(words);
  }

  // A level row tapped (not the ticked one). One the sale's customer may not buy at is asked about first: the tile
  // closes the sheet and puts the question. Only change_sale_price_level shows such a row.
  function chooseLevel(choice) {
    if (sale.customer && !mayBuyAt(sale.customer, choice.id, sale.records)) {
      onLevel(choice);
      return;
    }
    chooseSaleLevel(choice.id);
    setSaid(t("sale.sellingAt", { level: choice.name }));
  }

  function choiceOf(levelId) {
    return sale.choices.find((choice) => choice.id === levelId) ?? sale.choices[0];
  }

  // Edit contact's Save. A starting level changed here goes to the sale when a customer set its level; one set by
  // hand stays, unless this person may no longer buy at it and only they may be sold to at their own.
  async function saveContact(details) {
    const before = customerLevels(sale.customer, sale.records).start;
    await withSaveModule("customerContact", ({ saveCustomerContact }) => saveCustomerContact(details));
    const saved = await db.customers.get(details.customerId);
    picker.reload();
    if (!saved || held) return;
    const { start } = customerLevels(saved, sale.records);
    if (!switches) setLineLevels(ownLinesOutside(saleLineLevelsOf(), saved, sale.records), undefined);
    const outside = !switches && !mayBuyAt(saved, sale.level.id, sale.records);
    if (!outside && (saleLevelSetBy() !== "customer" || start === before)) return;
    chooseSaleCustomer(saved, sale.records);
    setSaid(t("sale.sellingFor", { level: choiceOf(start).name, name: displayName(saved.name) }));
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

  const own = !switches && sale.customer ? customerLevels(sale.customer, sale.records).allowed : [];
  const rows = switches ? sale.choices : own.length > 1 ? sale.choices.filter((choice) => own.includes(choice.id)) : [];
  const hasRows = rows.length > 0;
  const levels = hasRows && (
    <div role="group" aria-label={t("sale.sellingAt", { level: sale.level.name })} aria-describedby={held ? "sale-money-received" : undefined} data-sale-levels="" className="flex flex-col gap-2">
      {/* Phone: two columns, the base first and on a row of its own when the count is odd (styles.css, .level-choices),
          56px each, a long name cut after two lines (the accessible name is the whole of it). Wide: one under the other
          in the narrow column. */}
      <div className={wide ? "flex flex-col gap-2" : "level-choices"} data-odd={!wide && rows.length % 2 === 1 ? "" : undefined}>
        {rows.map((choice, index) => {
          const on = choice.id === sale.level.id;
          return (
            <button
              key={choice.id ?? "base"}
              type="button"
              data-sale-level={choice.id ?? "base"}
              aria-pressed={on}
              disabled={held && !on}
              autoFocus={wide && index === 0}
              // The ticked one is the sale's level: tapping it changes nothing.
              onClick={() => { if (!held && !on) chooseLevel(choice); }}
              // Wide: a name on two lines still fits the 56px row of the narrow column.
              className={`flex min-h-14 w-full min-w-0 items-center justify-between rounded-2xl border-2 ${wide ? "gap-3 px-3 text-[18px] leading-snug" : "gap-1.5 px-2 py-1 text-[17px] leading-tight"} text-left font-name text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${on ? SELECTED_TILE_COLOURS : "border-edge bg-white"}`}
            >
              <span className={`min-w-0 break-words ${wide ? "" : "line-clamp-2"}`}>{choice.name}</span>
              {on && <Check size={wide ? 22 : 20} aria-hidden="true" className="shrink-0 text-primary" />}
            </button>
          );
        })}
      </div>
      {held && <p id="sale-money-received" data-money-received="" className="font-body text-helper text-[#475569]">{t("sale.moneyReceived")}</p>}
    </div>
  );
  // Edit contact and Remove: two equal buttons on the phone, together under the search on wide.
  const actions = sale.customerId && (
    <div data-sale-customer-actions="" className={wide ? "flex shrink-0 justify-end gap-3" : edits ? "grid grid-cols-2 gap-2" : "flex"}>
      {edits && sale.customer && (
        <PosSecondaryButton type="button" data-edit-sale-customer="" onClick={(event) => { editOpener.current = event.currentTarget; setEditing(true); }}
          className={wide ? "min-w-40 max-w-60 break-words border-2! px-3 text-[17px] text-[#0F172A]!" : "min-h-12 w-full min-w-0 px-3 text-[17px]"}>
          {wide ? t("collect.editContact") : <span className="block w-full truncate">{t("collect.editContact")}</span>}
        </PosSecondaryButton>
      )}
      {/* Phone: one line, a long name cut with an ellipsis; the accessible name is the whole text. */}
      <PosSecondaryButton type="button" data-remove-customer="" onClick={() => removeSaleCustomer({ toBase: !switches && !held })}
        className={wide ? "min-w-40 max-w-60 break-words border-2! px-3 text-[17px] text-[#0F172A]!" : "min-h-12 w-full min-w-0 px-3 text-[17px]"}>
        {wide ? t("sellItems.remove", { name: sale.name }) : <span className="block w-full truncate">{t("sellItems.remove", { name: sale.name })}</span>}
      </PosSecondaryButton>
    </div>
  );
  const picking = (
    <CustomerPicker picker={picker} query={query} onQuery={setQuery} selectedId={sale.customerId} pinnedId={sale.customerId} levels={sale.records} onSelect={choose} onNew={() => setAdding(true)} compact={wide}
      fill={wide} underSearch={wide && actions ? actions : null} />
  );

  return (
    <>
    {/* Wide with the level rows: two columns need the large dialog; New person's form keeps the usual one. */}
    <LockSheet titleId="customer-sheet-title" mark="data-customer-sheet" size={hasRows && !adding ? "large" : undefined} onClose={() => { if (!saving) onClose(); }}>
      <div data-customer-sheet-body="" className="flex min-w-0 flex-col gap-3">
        <SheetHeader title={t(adding ? "credit.newPerson" : "sale.customer")} titleId="customer-sheet-title" onClose={onClose} closeLabel={t("collect.close")} closeRef={closeRef} closeProps={{ disabled: saving }} />
        {adding ? (
          <>
            <NewPerson params={{}} onPick={saveNew} busy={saving} />
            {failed && <p role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{t("contact.saveFailed")}</p>}
          </>
        ) : wide ? (
          // One height, so the dialog does not move as the search narrows the people; each column scrolls inside.
          <div data-customer-columns="" className={`-mx-1 grid h-[440px] max-h-[calc(100dvh-160px)] shrink-0 grid-rows-[minmax(0,1fr)] gap-4 ${hasRows ? "grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "grid-cols-1"}`}>
            {hasRows && <div data-customer-levels-column="" className="min-h-0 overflow-y-auto p-1">{levels}</div>}
            <div data-customer-people-column="" className="flex min-h-0 min-w-0 flex-col gap-3 p-1">{picking}</div>
          </div>
        ) : (
          <>
            {levels}
            {actions}
            {picking}
          </>
        )}
        <p className="sr-only" role="status" aria-live="polite" data-level-said="">{said}</p>
      </div>
    </LockSheet>
    {/* Over the sheet, which stays as it was under it; Save or X goes back to it. */}
    {editing && sale.customer && (
      <LockSheet titleId="sale-contact-title" mark="data-sale-contact" onClose={() => { if (!editBusy) setEditing(false); }}>
        <SheetHeader title={t("contact.title", { name: sale.name })} titleId="sale-contact-title" onClose={() => setEditing(false)} closeLabel={t("collect.close")} closeRef={editCloseRef} closeProps={{ disabled: editBusy }} />
        <CustomerContactForm key={sale.customer.id} customer={sale.customer} onSave={saveContact} onSaved={() => setEditing(false)} onBusy={setEditBusy} />
      </LockSheet>
    )}
    </>
  );
}
