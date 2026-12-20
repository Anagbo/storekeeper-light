import { useEffect, useRef, useState } from "react";
import { normalizeCostInput } from "../db/products.js";
import { correctDeliveryLine, DELIVERY_ERROR } from "../db/stock.js";
import { formatDate } from "../lib/formatDate.js";
import { formatPesewasText } from "../lib/parsePesewas.js";
import { cleanQuantityText, parseQuantityMilli, QUANTITY_SCALE, quantityText } from "../lib/quantity.js";
import { unitAllowsFraction } from "../lib/units.js";
import { useCan } from "../sync/role.js";
import { askSellerFirst } from "../sync/sellingAs.js";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { focusElement } from "./dialogFocus.js";
import { QuantityInput } from "./fields.jsx";
import { fieldErrorProps } from "./formErrors.js";
import { posText as t } from "./i18n.js";
import MoneyField from "./MoneyField.jsx";
import { LockSheet } from "./OwnerLock.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { SheetHeader } from "./ScreenHeader.jsx";
import { costProblem, STEP } from "./StockArrived.jsx";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import { useWideDialogs } from "./WideDialog.jsx";

// rules_global.delivery_correction points 1 to 3, 8 and 9: Correct this delivery, one line of a delivery that was
// typed wrong. A bottom sheet on the phone, a dialog on wide. The fields are those of Stock arrived (80), filled
// with what the line has; Save is off until one of them differs. Quantity 0 removes the line.
// event: the line's stock event as it is saved, not the figures of the screen: those have no cost when profit is
// switched off in Settings, and a Save with an empty cost would change it.
export default function CorrectDelivery({ event, item, onClose, onCorrected, onRefused }) {
  const wide = useWideDialogs();
  const showCost = useCan("set_costs");
  const oldCost = event.unitCostPesewas ?? null;
  const oldQuantity = quantityText(event.signedQuantityMilli);
  const [quantity, setQuantity] = useState(oldQuantity);
  const [cost, setCost] = useState(() => formatPesewasText(oldCost));
  const [saving, setSaving] = useState(false);
  // Why the last Save was refused: "countedSince" (no Save can work any more), "correctFailed" or "".
  const [failed, setFailed] = useState("");
  const savingRef = useRef(false);
  const titleRef = useRef(null);
  const saveRef = useRef(null);
  const close = () => { if (!savingRef.current) onClose(); };
  useBackHandler(true, close);
  useBackBlock(saving);
  useShowAboveKeyboard(saveRef, "correct");
  // The dialog on wide moves the focus itself.
  useEffect(() => { if (!wide && typeof document !== "undefined") focusElement(titleRef.current); }, []);

  // The text of the line as it was is always its own quantity, whatever the unit of the item is now.
  const quantityMilli = quantity === oldQuantity ? event.signedQuantityMilli : parseQuantityMilli(quantity, item.unit);
  const quantityValid = Number.isSafeInteger(quantityMilli);
  // A removed line has no cost to check.
  const costReason = showCost && quantityMilli !== 0 ? costProblem(cost) : "";
  const unitCostPesewas = showCost && !costReason && quantityMilli !== 0 ? normalizeCostInput({ cost }) : null;
  const costDiffers = showCost && quantityMilli !== 0 && unitCostPesewas !== oldCost;
  const reason = quantityValid ? costReason : t("stock.invalidQuantity");
  const ready = failed !== "countedSince" && !reason && (quantityMilli !== event.signedQuantityMilli || costDiffers);

  const step = (by) => setQuantity(quantityText(Math.max(0, (quantityMilli || 0) + by * QUANTITY_SCALE)));

  async function save() {
    if (savingRef.current || !ready || askSellerFirst(() => void save())) return;
    savingRef.current = true;
    setSaving(true);
    setFailed("");
    try {
      await correctDeliveryLine({ stockEventId: event.id, quantityMilli, unitCostPesewas });
      onCorrected();
    } catch (error) {
      // Nothing was written. The sheet stays open with what was typed.
      console.error("Could not correct the delivery.", error?.code ?? error?.name);
      setFailed(error?.code === DELIVERY_ERROR.countedSince ? "countedSince" : "correctFailed");
      onRefused();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <LockSheet titleId="correct-delivery-title" mark="data-correct-delivery-sheet" onClose={close}>
      <div data-correct-delivery-form="" className="flex flex-col gap-3">
        <SheetHeader title={t("deliveries.correctTitle")} titleId="correct-delivery-title" titleRef={titleRef} onClose={close} closeLabel={t("collect.close")} closeProps={{ disabled: saving }} />
        <p className="break-words text-[17px] font-name text-[#0F172A]">{item.name}</p>
        <p data-correct-arrived="" className="flex flex-wrap items-baseline justify-between gap-x-3 text-[17px] text-[#0F172A]">
          <span className="font-name">{t("stock.arrivedOn")}</span>
          <span className="font-amount tabular-nums">{formatDate(event.arrivedAt ?? event.createdAt)}</span>
        </p>
        <div data-correct-quantity="" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span aria-hidden="true" className="text-[17px] font-name text-[#0F172A]">{t("deliveries.quantity")}</span>
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            <button type="button" aria-label={t("sellItems.less", { name: item.name })} disabled={saving || !(quantityMilli > 0)} onClick={() => step(-1)} className={STEP}>−</button>
            <QuantityInput
              aria-label={t("sellItems.quantity", { name: item.name })}
              inputMode={unitAllowsFraction(item.unit) ? "decimal" : "numeric"}
              disabled={saving}
              value={quantity}
              onChange={(change) => setQuantity(cleanQuantityText(change.target.value, item.unit))}
              {...fieldErrorProps(!quantityValid, "correct-delivery-why")}
              className="h-12 w-20 min-w-0 rounded-[12px] border border-slate-500 bg-transparent px-1 text-center text-lg font-input tabular-nums outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring"
            />
            <button type="button" aria-label={t("sellItems.more", { name: item.name })} disabled={saving} onClick={() => step(1)} className={STEP}>+</button>
          </div>
        </div>
        {showCost && (
          <label data-correct-cost="" className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-[17px] font-name text-[#0F172A]">{t("stock.paidForOne")}</span>
            <MoneyField label={t("stock.paidForOne")} value={cost} disabled={saving} onValue={setCost} {...fieldErrorProps(Boolean(costReason), "correct-delivery-why")} boxClassName="h-12 w-[184px]shrink-0 rounded-2xl border border-slate-500 px-3" textClassName="text-[17px] font-input" />
          </label>
        )}
        {failed && <AuthErrorLine id="correct-delivery-failed">{t(`deliveries.${failed}`)}</AuthErrorLine>}
        {reason && <FieldHint id="correct-delivery-why">{reason}</FieldHint>}
        <div ref={saveRef} className="flex scroll-mb-4 flex-col gap-3">
          <PosPrimaryButton type="button" data-correct-save="" disabled={saving || !ready} aria-describedby={failed ? "correct-delivery-failed" : reason ? "correct-delivery-why" : undefined} onClick={() => void save()}>{saving ? t("items.saving") : t("items.save")}</PosPrimaryButton>
          <PosSecondaryButton type="button" disabled={saving} onClick={close} className={`w-full${wide ? " max-w-[240px] self-center" : ""}`}>{t("staff.cancel")}</PosSecondaryButton>
        </div>
      </div>
    </LockSheet>
  );
}
