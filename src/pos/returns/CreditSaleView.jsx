import { useMemo } from "react";
import { displayName } from "../../lib/displayName.js";
import { formatDate, formatTime } from "../../lib/formatDate.js";
import { formatGhs } from "../../lib/money.js";
import { toInternationalPhone } from "../../lib/phoneNumber.js";
import { jsonLines, soldMilliOf } from "../../utils/returnsCounted.js";
import { PosActionBar, PosPage, useTaskColumn } from "../PosComponents.jsx";
import { CopyReceiptButton, ReceiptFailedLine, ReceiptOfflineLine, SendReceiptButton, useReceiptActions } from "../ReceiptActions.jsx";
import { getSaleReceiptText, isReceiptTemplatesEnabled } from "../receiptTemplates.js";
import { ScreenHeader, SectionHeading } from "../ScreenHeader.jsx";
import { lineLabel, ReturnGate, RETURNS_WIDTH_PX, RowsCard } from "./ReturnParts.jsx";
import { saleFigures } from "./returnRules.js";
import { posText as t } from "./returnsWords.js";
import { useSaleReturns } from "./useSaleReturns.js";

// The receipt of the sale as it was made; a record that cannot give one has no receipt buttons.
function receiptOf(sale, shopName) {
  if (!sale || !isReceiptTemplatesEnabled()) return "";
  try {
    return getSaleReceiptText(sale, shopName);
  } catch (error) {
    console.warn(`The receipt of sale ${sale.id} could not be built.`, error);
    return "";
  }
}

// 30 in the credit view (returns-design.md S1 b): a credit or part-paid sale, opened from its card on the customer's
// page. Never a cost. Back returns to that page.
export function CreditSaleView({ saleId, shopName, undoAsk, onBack, onReturn }) {
  const wide = Boolean(useTaskColumn());
  const data = useSaleReturns(saleId);
  const sale = data?.sale;
  const receiptText = useMemo(() => receiptOf(sale, shopName), [sale?.id, shopName]);
  const actions = useReceiptActions(receiptText, toInternationalPhone(sale?.customer_phone) ?? "");
  const header = <ScreenHeader title={t("saleRecorded.sale")} onBack={onBack} wide={wide} />;
  if (!data) return <PosPage taskWidth={RETURNS_WIDTH_PX} className="flex flex-col gap-3">{header}<p role="status">{t(data === undefined ? "app.loadingScreen" : "credit.screenNotLoaded")}</p></PosPage>;

  const when = new Date(sale.createdAt);
  const figures = saleFigures(sale, data.records);
  const lines = jsonLines(sale.items_json);
  const send = receiptText && <SendReceiptButton look="other" onClick={() => void actions.send()} />;
  const copy = receiptText && <CopyReceiptButton look="other" className="h-14!" onClick={() => void actions.copy()} copied={actions.copied} />;
  const notes = receiptText && <><ReceiptOfflineLine online={actions.online} /><ReceiptFailedLine failed={actions.failed} /></>;

  return (
    <PosPage taskWidth={RETURNS_WIDTH_PX} className="flex flex-col gap-3">
      {header}
      <RowsCard data-credit-sale="" rows={[
        ...(sale.receipt_no ? [{ key: "receipt", label: t("receipt.number"), value: sale.receipt_no }] : []),
        { key: "date", label: t("receipt.date"), value: `${formatDate(when)}, ${formatTime(when)}` },
        ...(data.customerName ? [{ key: "customer", label: t("sale.customer"), value: displayName(data.customerName) }] : [])
      ]} />
      <SectionHeading className="pb-0!">{t("sell.items")}</SectionHeading>
      <RowsCard
        data-credit-lines=""
        limitKey={saleId}
        rows={lines.map((line, index) => ({
          key: `line-${index}`, label: lineLabel(line, soldMilliOf(line)), value: formatGhs(line.total_amount ?? 0), amount: true
        }))}
        last={[
          ["total", "review.total", figures.totalPesewas],
          ...(figures.returnedPesewas > 0 ? [["returned", "money.returned", figures.returnedPesewas]] : []),
          ["paid", "collect.paid", figures.paidPesewas],
          ...(figures.correctedPesewas > 0 ? [["corrected", "transactions.corrected", figures.correctedPesewas]] : []),
          ["owed", "saleRecorded.owedLabel", figures.owedPesewas]
        ].map(([key, label, pesewas]) => ({ key, label: t(label), value: formatGhs(pesewas), amount: true }))}
      />
      <ReturnGate saleId={saleId} undoAsk={undoAsk} onReturn={onReturn}>{(button) => (wide
        ? (receiptText || button) && <PosActionBar grid secondary={<>{send}{copy}</>} reason={notes}>{button}</PosActionBar>
        : <div className="flex flex-col gap-2">{send}{copy}{notes}{button}</div>
      )}</ReturnGate>
    </PosPage>
  );
}
