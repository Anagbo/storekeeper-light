import { Banknote, Phone } from "lucide-react";
import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { localDateString } from "../utils/installments.js";
import { hasUsablePhone } from "../lib/phoneNumber.js";
import { useCan } from "../sync/role.js";
import { posText as t } from "./startTexts.js";
import { AddButton, PosStatusTag } from "./PosComponents.jsx";
import { SECONDARY_TINT } from "./softTile.js";
import { PriceLevelTag } from "./Strips.jsx";

// The one card for a person or supplier with money to settle: 22 (Collect first) and 32 (Owed list)
// through PersonRow below (rules_global.person_row), 46 (You owe suppliers) directly.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Due tag wording and colour, shared by 22, 32 and 46: grey when more than 3 days away, amber when
// 3 days or less or due today, red when late, nothing without a date. People and suppliers read
// "Due today", "Due tomorrow", "Due in 5 days" and "Late 2 days". `today` is a local yyyy-mm-dd.
export function dueTag(dueDate, { today = localDateString(), wording = "person" } = {}) {
  if (!DATE.test(dueDate ?? "") || !DATE.test(today ?? "")) return null;
  const days = Math.round((Date.parse(`${dueDate}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86_400_000);
  if (!Number.isFinite(days)) return null;
  const plural = (n) => (n === 1 ? "" : "s");
  const keys = wording === "supplier"
    ? { late: "debt.lateDays", today: "supplier.dueToday", tomorrow: "supplier.dueTomorrow", soon: "supplier.dueInDays" }
    : { late: "debt.lateDays", today: "debt.dueToday", tomorrow: "debt.dueTomorrow", soon: "debt.inDays" };
  if (days < 0) return { tone: "red", days, label: t(keys.late, { days: -days, plural: plural(-days) }) };
  if (days === 0) return { tone: "amber", days, label: t(keys.today) };
  if (days === 1) return { tone: "amber", days, label: t(keys.tomorrow) };
  return { tone: days <= 3 ? "amber" : "neutral", days, label: t(keys.soon, { days, plural: plural(days) }) };
}

export function DueTag({ dueDate, today, wording = "person", large = false }) {
  const tag = dueTag(dueDate, { today, wording });
  if (!tag) return null;
  return <PosStatusTag tone={tag.tone} large={large}>{tag.label}</PosStatusTag>;
}

// A Call link only for a valid phone number; never a greyed, disabled Call button (46 suppliers).
export function callHrefFor(phone) {
  if (!hasUsablePhone(phone)) return "";
  return `tel:${String(phone).replace(/[^\d+]/g, "")}`;
}

// rules_global.person_row (decided 21 Nov 2026): on 22 and 32 any saved number counts, even one that
// fails the WhatsApp check. "" when no number is saved (nothing with a digit in it).
export function hasSavedPhone(phone) {
  return typeof phone === "string" && /\d/.test(phone);
}

export function telHrefFor(phone) {
  return hasSavedPhone(phone) ? `tel:${phone.replace(/[^\d+]/g, "")}` : "";
}

export function WhatsAppIcon({ size = 27 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" className="fill-whatsapp" />
      <path d="M8.5 7.2c.3-.5.8-.5 1.1-.3l1 2c.1.3 0 .6-.2.8l-.6.7c.7 1.3 1.7 2.3 3 3l.8-.6c.2-.2.5-.2.8-.1l1.9 1c.3.2.4.6.2 1-.4 1-1.4 1.6-2.4 1.4-3.2-.7-6-3.4-6.8-6.5-.1-.6.1-1.1.3-1.6z" fill="#fff" />
    </svg>
  );
}

const AMOUNT_SIZES = { 22: "text-[22px]", 24: "text-[24px]", 26: "text-[26px]", 28: "text-[28px]" };
// Soft look (rules_global.visual_system, run 3): WhatsApp and Call are secondary buttons (the tint, a transparent
// 2px frame keeps their 52px), the green action is the one filled button with no outline, an outlined Pay (46, not
// urgent) is the tint, and a framed card is the 1px #E2E8F0 hairline.
const SQUARE = `grid h-[52px] w-[52px] shrink-0 place-items-center rounded-control border-2 border-transparent ${SECONDARY_TINT} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`;

// Top row: the name (bold 19px, up to 2 lines, capital first letter) and the amount (bold, never
// shrunk or clipped) on the right; the due tag under the name. Bottom row: the green action (52px,
// takes the remaining width), then WhatsApp (when given) and Call (only with a valid number).
// `whatsapp.onClick` is the shared reminder check on 22 (rules_global.reminders).
// `dateText` (46): the due date under the tag; `cardWide` (46 on wide): the larger name and amount, 15px tags,
// the date beside the tag and the buttons at the bottom of an equal-height card.
// `action.outlined` (46): the outlined green Pay (2px #03543F, white, green text) for a supplier not urgent;
// `reserveCall` keeps the 52px Call slot (empty) when there is no number, so Pay is the same width on every card.
// `framed` draws the card border (46); on 22 the card sits inside the Owed card without one.
export function PartyCard({
  framed = true,
  name,
  onNameClick,
  nameLabel,
  amountPesewas,
  amountSize = 24,
  dueDate,
  today,
  wording = "person",
  action,
  whatsapp,
  phone,
  callLabel,
  callAnyNumber = false,
  extra = null,
  wide = false,
  maskedAmount = null,
  dateText = "",
  cardWide = false,
  reserveCall = false,
  onEdit,
  editLabel,
  tagsBelow = false,
  levelTag = null,
  ...rest
}) {
  const shown = displayName(name);
  const callHref = callAnyNumber ? telHrefFor(phone) : callHrefFor(phone);
  // No action (a person who may only look): Call alone takes its place with its word, and nothing at all leaves no row.
  const ActionIcon = action?.icon;
  const callAlone = !action && !whatsapp?.onClick && !extra;
  const mainPlace = `flex ${wide ? "h-12 w-40 shrink-0" : cardWide ? "h-[52px] w-48 shrink-0" : "h-[52px] min-w-0 flex-1"} items-center justify-center gap-2 rounded-control border-2 border-transparent px-4 text-lg font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`;
  // rules_global.owed_redesign, CUSTOMER CARDS (21 Dec 2026), phone: the tag is on the name's row, 12px
  // after the name, centred with it and the amount; it drops under the name only when the two do not fit.
  // The amount keeps its own column, so it never moves under the name. A date (46) has its own line.
  // A dropped tag stays on one line: in a narrow name column it runs on under the amount (below it, gap-y-3).
  // `wide` (22 Home wide) and `cardWide` (46 wide) keep the name with its tag below, both in the name's column, so
  // the tag and the date never run into the amount (wide_v2 K): the date drops under the tag without room.
  // `tagsBelow` (32, owner 28 Dec 2026): the name on one line with the amount; on the line under them the due tag,
  // then the price level tag, both at the left. The due tag is never cut; the level's name is.
  const inline = !wide && !cardWide && !tagsBelow;
  const nameText = `line-clamp-2 min-w-0 break-words ${cardWide ? "text-[21px]" : "text-[19px]"} leading-tight font-name`;
  // screen_hierarchy (i): a person or supplier name in a card is not a heading.
  const nameSpan = <span data-party-name="" className={inline ? `max-w-full ${nameText}` : `col-start-1 row-start-1 ${nameText}`}>{shown}</span>;
  const tagLine = dueDate && (
    <div data-party-tag="" className={inline ? "flex shrink-0 whitespace-nowrap" :`col-start-1 row-start-2 mt-1.5 min-w-0 whitespace-nowrap ${dateText ? "flex flex-wrap items-center gap-x-3 gap-y-1" : ""}`}>
      <DueTag dueDate={dueDate} today={today} wording={wording} large={wide || cardWide} />
      {!inline && dateText && <span data-party-date="" className="text-helper font-body text-slate-600">{dateText}</span>}
    </div>
  );
  const tagsLine = tagsBelow && (dueDate || levelTag) && (
    <div data-party-line="" className="col-span-2 row-start-2 mt-1.5 flex min-w-0 items-stretch gap-2">
      {dueDate && <span data-party-tag="" className="flex shrink-0 whitespace-nowrap"><DueTag dueDate={dueDate} today={today} wording={wording} /></span>}
      {levelTag && <PriceLevelTag name={levelTag.name} more={levelTag.more} className="h-auto! min-h-8 max-w-full!" />}
    </div>
  );
  const nameColumn = tagsBelow ? <span data-party-name="" className="col-start-1 row-start-1 min-w-0 truncate text-[19px] font-name leading-tight">{shown}</span> : inline ? (
    <div data-party-heading="" className="col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-3">
      {nameSpan}{tagLine}
      {dueDate && dateText && <span data-party-date="" className="-mt-2 basis-full text-helper font-body text-slate-600">{dateText}</span>}
    </div>
  ) : <>{nameSpan}{tagLine}</>;
  // Phone with a tag: the amount's box is as tall as the tag (min-h-9), so the three are centred on one row,
  // and it stays on the name's line when the tag has dropped under.
  const amountPlace = tagsBelow ? "" : inline
    ? (dueDate ? "flex min-h-9 items-center" : "")
    : `${dueDate ? "row-span-2" : ""} self-center`;
  const amount = <span data-party-amount="" className={`col-start-2 row-start-1 whitespace-nowrap ${amountPlace} ${amountSize >= 28 ? "font-amount-big" : "font-amount"} leading-tight ${AMOUNT_SIZES[amountSize] ?? AMOUNT_SIZES[24]}`}>{maskedAmount ?? formatGhs(amountPesewas)}</span>;
  const top = onNameClick ? (
    // rules_global.person_row: the whole top row (name, tag, amount and the space between) opens the
    // detail; a light grey tint while pressed, nothing at rest.
    <button type="button" data-person-open="" onClick={onNameClick} aria-label={levelTag ? `${nameLabel}, ${levelTag.names.join(", ")}` : nameLabel} className={`grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 rounded-lg text-left active:bg-light-press focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring ${tagsBelow ? "min-h-12 content-center" : ""}`}>
      {nameColumn}{amount}{tagsLine}
    </button>
  ) : (
    // `onEdit` (46): a button laid over the whole top row (48px or taller), so the name stays a heading.
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 ${onEdit ? "relative min-h-12 content-start" : ""}`}>
      {nameColumn}{amount}
      {onEdit && <button type="button" data-party-edit="" onClick={onEdit} aria-label={editLabel} className="absolute inset-0 rounded-lg active:bg-slate-900/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring" />}
    </div>
  );
  const Frame = framed ? "section" : "div";
  return (
    <Frame {...rest} className={`flex min-w-0 ${wide ? "flex-row items-center gap-4" : "flex-col gap-3"} ${framed ? "rounded-[20px] border border-edge bg-white p-4" : ""}`}>
      {wide ? <div className="min-w-0 flex-1">{top}</div> : top}
      {(action || whatsapp?.onClick || callHref || extra) && <div className={`flex min-w-0 ${wide ? "shrink-0 gap-3" : "gap-2"} ${cardWide ? "mt-auto justify-end" : ""}`}>
        {action && <button type="button" aria-label={action.ariaLabel} onClick={action.onClick} className={`${mainPlace} ${action.outlined ? SECONDARY_TINT : "bg-primary text-on-primary"}`}>
          {ActionIcon && <ActionIcon size={22} aria-hidden="true" className="shrink-0" />}{action.label}
        </button>}
        {/* rules_global.whatsapp_links: a button that calls the shared opener (src/lib/openWhatsApp.js). */}
        {whatsapp?.onClick && (
          <button type="button" onClick={whatsapp.onClick} aria-label={whatsapp.label} className={`${SQUARE}${wide ? " h-12! w-12!" : ""}`}>
            {whatsapp.icon}
          </button>
        )}
        {callHref && (
          <a href={callHref} aria-label={callLabel} className={callAlone ? `${mainPlace} ${SECONDARY_TINT}` : `${SQUARE}${wide ? " h-12! w-12!" : ""}`}>
            <Phone size={22} aria-hidden="true" />{callAlone && t("collect.call")}
          </a>
        )}
        {!callHref && reserveCall && action && <span data-call-slot="" aria-hidden="true" className="h-[52px] w-[52px] shrink-0" />}
        {extra}
      </div>}
    </Frame>
  );
}

// rules_global.person_row: the person row of Home 22 (Collect first, the reference) and the Owed list 32.
// Name left and amount right on one line, the due tag, then Collect (main) with the icon-only WhatsApp
// and Call buttons when any number is saved, or "+ Add contact" when none is. The top row opens the
// detail (43 when late, 29 otherwise: one DebtorDetail route); the buttons never do.
// collectOutlined (wide Home, sweep_30b point 41): Sell is the page's one green button.
// `onWhatsApp` gets the click event (the shared reminder check, rules_global.reminders).
export function PersonRow({ name, amountPesewas, dueDate, today, wording = "person", phone, onOpen, onCollect, collectLabel, onWhatsApp, onAddContact, wide = false, collectOutlined = false, maskedAmount = null, tagsBelow = false, levelTag = null, ...rest }) {
  const shown = displayName(name);
  const saved = hasSavedPhone(phone);
  // Collect and the reminder (it saves an event) are take_debt_payment, the contact is manage_customers: every owner and
  // salesperson has both; the owner who may only look has neither.
  const collects = useCan("take_debt_payment");
  const addsContact = useCan("manage_customers");
  return (
    <PartyCard
      framed={false}
      {...rest}
      wide={wide}
      maskedAmount={maskedAmount}
      name={name}
      onNameClick={onOpen}
      nameLabel={t("person.openDetails", { name: shown })}
      tagsBelow={tagsBelow}
      levelTag={levelTag}
      amountPesewas={amountPesewas}
      amountSize={wide ? 28 : 22}
      dueDate={dueDate}
      today={today}
      wording={wording}
      action={collects ? { label: t("home.collect"), ariaLabel: collectLabel ?? t("home.collectPayment", { name: shown }), icon: Banknote, outlined: collectOutlined, onClick: onCollect } : null}
      whatsapp={saved && collects ? { onClick: onWhatsApp, label: t("home.whatsappCustomer", { name: shown }), icon: <WhatsAppIcon size={24} /> } : null}
      phone={phone}
      callAnyNumber
      callLabel={t("home.callCustomer", { name: shown })}
      extra={saved || !addsContact ? null : (
        // open_text_sweep (17 Nov 2026): "+ Add contact" is the add look, beside Collect.
        <AddButton onClick={onAddContact} aria-label={t("contact.addFor", { name: shown })} className="w-auto! shrink-0 px-3!">
          {t("contact.add")}
        </AddButton>
      )}
    />
  );
}
