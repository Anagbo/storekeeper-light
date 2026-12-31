import { useState } from "react";
import { Check } from "lucide-react";
import { recordReturn, undoReturn } from "../../db/returns.js";
import { displayName } from "../../lib/displayName.js";
import { formatGhs } from "../../lib/money.js";
import { formatQuantity } from "../../lib/quantity.js";
import { isSaveOutcomeUnknown } from "../../lib/saveAttempt.js";
import { askSellerFirst } from "../../sync/sellingAs.js";
import { jsonLines } from "../../utils/returnsCounted.js";
import { useBackBlock, useBackHandler } from "../browserBack.js";
import { LimitedList } from "../LimitedList.jsx";
import { ChoiceChip, PosCard, PosPage, PosPrimaryButton, PosSecondaryButton, PosStatusTag, RESULT_BAR_PAGE, useTaskColumn } from "../PosComponents.jsx";
import SaveAttemptNotice from "../SaveAttemptNotice.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "../ScreenHeader.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "../softTile.js";
import { useSaveAttempt } from "../useSaveAttempt.js";
import { Alert, lineLabel, ReturnFoot, RETURNS_WIDTH_PX, RowsCard, SaleLine } from "./ReturnParts.jsx";
import { canUndoReturn, lineRefund, planReturn, RETURN_REFUSAL } from "./returnRules.js";
import { posText as t } from "./returnsWords.js";
import { REFUSAL_WORDS, returnLines, stepMilli, useSaleReturns } from "./useSaleReturns.js";

const STEP = `grid h-12 w-12 shrink-0 place-items-center rounded-[14px] ${SECONDARY_TINT} text-xl font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`;
const PAGE = `${RESULT_BAR_PAGE} flex flex-col gap-3`;

// The pieces another phone returned meanwhile: the save, or the plan here, says there are not that many left.
const GONE = new Set([RETURN_REFUSAL.tooMany, RETURN_REFUSAL.allReturned]);

// step: items, where or recorded. chosen and damaged go by the line of the sale; saved is the record of the return.
const NEW_DRAFT = Object.freeze({ step: "items", chosen: {}, damaged: {}, method: "cash", saved: null });

// (a) One line of the sale: how many of it come back.
function LineCard({ entry: { line, sold, returned, left }, quantity, onChange }) {
  const n = formatQuantity(left, line.unit);
  return (
    <PosCard data-return-line="" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <CardTitle as="h2" className="[overflow-wrap:anywhere]">{line.name}</CardTitle>
        {Number.isSafeInteger(line.unitPricePesewas) && <span className="shrink-0 whitespace-nowrap text-[17px] font-amount text-[#0F172A]">{t("sellItems.each", { amount: formatGhs(line.unitPricePesewas) })}</span>}
      </div>
      <p className="text-[17px] font-body text-[#475569]">{t("returns.sold", { n: formatQuantity(sold, line.unit) })}</p>
      {returned > 0 && <div><PosStatusTag tone="amber">{t("returns.already", { n: formatQuantity(returned, line.unit) })}</PosStatusTag></div>}
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" data-return-less="" aria-label={t("sellItems.less", { name: line.name })} disabled={quantity <= 0} onClick={() => onChange(stepMilli(quantity, -1, left))} className={STEP}>−</button>
        <output data-return-quantity="" aria-label={t("sellItems.quantity", { name: line.name })} className="min-w-12 text-center text-[22px] font-amount tabular-nums text-[#0F172A]">{formatQuantity(quantity)}</output>
        <button type="button" data-return-more="" aria-label={t("sellItems.more", { name: line.name })} disabled={quantity >= left} onClick={() => onChange(stepMilli(quantity, 1, left))} className={STEP}>+</button>
        <span className="ml-1 min-w-0 text-[17px] font-body text-[#475569]">{returned > 0 ? t("returns.toReturnUpTo", { n }) : t("returns.toReturn")}</span>
      </div>
    </PosCard>
  );
}

// Two choices side by side, one of them chosen.
function Choice({ label, options, value, onChange, disabled }) {
  return (
    <PosCard role="group" aria-label={label} className="flex min-w-0 flex-col gap-2">
      <CardTitle as="h2">{label}</CardTitle>
      <div className="grid grid-cols-2 gap-2">
        {options.map(([id, words]) => (
          <ChoiceChip key={id} data-return-choice={id} selected={value === id} disabled={disabled} onClick={() => onChange(id)} className="min-h-14 text-[17px]">{words}</ChoiceChip>
        ))}
      </div>
    </PosCard>
  );
}

// What was given back of a return: off the debt, then in cash or by MoMo.
function moneyRows({ offDebtPesewas, paidBackPesewas }, name, paidLabel) {
  return [
    ...(offDebtPesewas > 0 ? [{ key: "off-debt", label: t("returns.offDebt", { name }), value: formatGhs(offDebtPesewas), amount: true }] : []),
    ...(paidBackPesewas > 0 ? [{ key: "paid-back", label: paidLabel, value: formatGhs(paidBackPesewas), amount: true }] : [])
  ];
}

// The three screens of a return (returns-design.md): Return items, Where do they go? and Return recorded. Every
// decision is planReturn's; the save makes the plan again from what is on the phone. Never a cost.
// draft, onDraft: what was chosen so far, kept with the page (its params), so that a turned tablet or a window made
// wider, which draws the page anew, loses nothing.
export function ReturnScreens({ saleId, draft, onDraft, onBack }) {
  const wide = Boolean(useTaskColumn());
  const data = useSaleReturns(saleId);
  const { step, chosen, damaged, method, saved } = { ...NEW_DRAFT, ...draft };
  const keep = (change) => onDraft({ ...NEW_DRAFT, ...draft, ...change });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saveAttempt = useSaveAttempt();
  const toItems = () => { if (!busy) { setMessage(""); keep({ step: "items" }); } };
  useBackHandler(step === "where", toItems);
  useBackBlock(busy);

  if (!data) {
    return (
      <PosPage taskWidth={RETURNS_WIDTH_PX} className={PAGE}>
        <ScreenHeader title={t("returns.title")} onBack={onBack} wide={wide} />
        <p role="status">{t(data === undefined ? "app.loadingScreen" : "credit.screenNotLoaded")}</p>
      </PosPage>
    );
  }
  const { sale, who, settings, records, products } = data;
  const name = displayName(data.customerName);

  if (step === "recorded") return <Recorded data={data} saved={saved} name={name} wide={wide} onBack={onBack} />;

  const entries = returnLines(data);
  // Never more than what is left now, also when another phone's return arrived meanwhile.
  const picked = entries.map((entry) => ({ ...entry, quantity: Math.min(chosen[entry.lineIndex] ?? 0, entry.left) })).filter(({ quantity }) => quantity > 0);
  const lines = picked.map(({ line, lineIndex, quantity }) => ({
    lineIndex, quantityMilli: quantity, ...(line.productId && { destination: damaged[lineIndex] ? "damaged" : "shelf" })
  }));
  const refund = picked.reduce((sum, { line, returned, quantity }) => sum + lineRefund(line, returned, quantity), 0);

  if (step === "items") {
    const refusal = REFUSAL_WORDS[data.refusal];
    return (
      <PosPage key="items" taskWidth={RETURNS_WIDTH_PX} className={PAGE}>
        <ScreenHeader title={t("returns.title")} onBack={onBack} wide={wide} />
        <SaleLine sale={sale} customerName={name} />
        <Alert data-return-message="">{message || (refusal && t(refusal))}</Alert>
        <LimitedList rows={entries} resetKey={saleId} rowSelector="[data-return-line]">{(shown) => (
          <div className="flex min-w-0 flex-col gap-3">
            {shown.map((entry) => (
              <LineCard key={entry.lineIndex} entry={entry} quantity={Math.min(chosen[entry.lineIndex] ?? 0, entry.left)}
                onChange={(quantity) => { setMessage(""); keep({ chosen: { ...chosen, [entry.lineIndex]: quantity } }); }} />
            ))}
          </div>
        )}</LimitedList>
        <ReturnFoot above={
          <p data-money-back="" className="flex items-baseline justify-between gap-3 rounded-[14px] bg-light px-4 py-3 text-[17px] text-[#0F172A]">
            <span className="font-name">{t("returns.moneyBack")}</span>
            <strong className="shrink-0 whitespace-nowrap font-amount">{formatGhs(refund)}</strong>
          </p>
        }>
          <PosPrimaryButton type="button" data-return-next="" disabled={!lines.length || Boolean(data.refusal)} onClick={() => {
            // What shows is what is taken along: a number cut to what is left stays cut.
            setMessage("");
            keep({ step: "where", chosen: Object.fromEntries(picked.map(({ lineIndex, quantity }) => [lineIndex, quantity])) });
          }}>{t("credit.next")}</PosPrimaryButton>
        </ReturnFoot>
      </PosPage>
    );
  }

  const plan = planReturn({ sale, lines, method, who, settings, records, products });

  async function save() {
    if (busy) return;
    if (askSellerFirst(() => void save())) return;
    setBusy(true);
    setMessage("");
    // What the person chose, not what is left now: the save itself says when pieces are gone.
    const content = { saleId, method, lines: Object.entries(chosen).filter(([, quantity]) => quantity > 0).map(([index, quantityMilli]) => ({
      lineIndex: Number(index), quantityMilli, ...(entries[index]?.line.productId && { destination: damaged[index] ? "damaged" : "shelf" })
    })) };
    try {
      keep({ step: "recorded", saved: await saveAttempt.run(content, (attemptId) => recordReturn({ ...content, attemptId })) });
    } catch (error) {
      console.error(`Could not record a return of sale ${saleId}.`, error);
      if (GONE.has(error?.code)) {
        setMessage(t("returns.otherPhone"));
        keep({ step: "items" });
      } else if (!isSaveOutcomeUnknown(error)) {
        setMessage(t(REFUSAL_WORDS[error?.code] ?? "upload.saveFailed"));
      }
    } finally {
      setBusy(false);
    }
  }

  const money = plan.ok && (
    <section key="money" className="flex min-w-0 flex-col gap-1">
      <SectionHeading className="pb-1!">{t("returns.moneyBack")}</SectionHeading>
      <RowsCard data-return-money="" rows={moneyRows(plan, name, name ? t("returns.refundedTo", { name }) : t("returns.moneyBack"))} />
    </section>
  );
  const paidBy = plan.ok && plan.paidBackPesewas > 0 && (
    <Choice key="by" label={t("returns.refundedBy")} value={method} onChange={(by) => keep({ method: by })} disabled={busy} options={[["cash", t("collect.cash")], ["momo", t("collect.momo")]]} />
  );
  return (
    <PosPage key="where" taskWidth={RETURNS_WIDTH_PX} className={PAGE}>
      <ScreenHeader title={t("returns.title")} onBack={toItems} wide={wide} />
      <LimitedList rows={picked.filter(({ line }) => line.productId)} resetKey={saleId} rowSelector="[data-return-where]">{(shown) => shown.map(({ line, lineIndex, quantity }) => (
        <div key={lineIndex} data-return-where="" className="flex min-w-0 flex-col gap-1.5">
          <p className="text-[17px] font-body text-[#475569] [overflow-wrap:anywhere]">{lineLabel(line, quantity)}</p>
          <Choice label={t("returns.where")} value={damaged[lineIndex] ? "damaged" : "shelf"} disabled={busy}
            onChange={(to) => keep({ damaged: { ...damaged, [lineIndex]: to === "damaged" } })}
            options={[["shelf", t("returns.shelf")], ["damaged", t("returns.damaged")]]} />
        </div>
      ))}</LimitedList>
      {wide ? [paidBy, money] : [money, paidBy]}
      <Alert data-return-message="">{message}</Alert>
      <SaveAttemptNotice saveAttempt={saveAttempt} busy={busy} onTryAgain={() => void save()} />
      <ReturnFoot>
        <PosPrimaryButton type="button" data-return-record="" disabled={busy} onClick={() => void save()}>{t("returns.record")}</PosPrimaryButton>
      </ReturnFoot>
    </PosPage>
  );
}

// (c) What was recorded, from the saved record. Undo this return: the owner, while it is the newest of the sale.
function Recorded({ data, saved, name, wide, onBack }) {
  const { sale, who, records } = data;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sold = jsonLines(sale.items_json);
  const mayUndo = canUndoReturn({ returned: saved, who, records });

  async function undo() {
    if (busy) return;
    if (askSellerFirst(() => void undo())) return;
    setBusy(true);
    setFailed(false);
    try {
      await undoReturn(saved.id);
      onBack();
    } catch (error) {
      console.error(`Could not undo the return ${saved.id}.`, error);
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <PosPage key="recorded" taskWidth={RETURNS_WIDTH_PX} className={PAGE}>
      <section className="pt-2 text-center">
        <div data-check-circle="" className="mx-auto mb-3 grid h-20 w-20 place-items-center rounded-full bg-status-green-900 text-white"><Check size={56} aria-hidden="true" /></div>
        <ScreenHeader title={t("returns.recorded")} wide={wide} />
        <SaleLine sale={sale} customerName={name} />
      </section>
      <RowsCard
        data-return-recorded=""
        limitKey={saved.id}
        rows={jsonLines(saved.lines_json).map(({ lineIndex, quantityMilli, destination }) => ({
          key: `line-${lineIndex}`, label: lineLabel(sold[lineIndex], quantityMilli), value: destination ? t(`returns.${destination}`) : ""
        }))}
        last={[
          ...moneyRows(saved, name, t(`returns.refunded.${saved.paidBackMethod ?? "cash"}`)),
          ...(sale.debtId ? [{ key: "now-owes", label: t("returns.nowOwes", { name }), value: formatGhs(data.nowOwesPesewas), amount: true }] : [])
        ]}
      />
      <Alert>{failed && t("upload.saveFailed")}</Alert>
      <ReturnFoot>
        {mayUndo && <PosSecondaryButton type="button" tone="danger" data-return-undo="" disabled={busy} onClick={() => void undo()}>{t("returns.undo")}</PosSecondaryButton>}
        <PosPrimaryButton type="button" data-return-done="" disabled={busy} onClick={onBack}>{t("saleRecorded.done")}</PosPrimaryButton>
      </ReturnFoot>
    </PosPage>
  );
}
