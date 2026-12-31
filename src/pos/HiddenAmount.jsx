import { Eye, EyeOff } from "lucide-react";
import { formatGhs, formatMoneySymbol } from "../lib/money.js";
import { posText as t } from "./startTexts.js";
import { SECONDARY_DISABLED } from "./softTile.js";

// rules_global.hide_amounts: the one rendering every hidden shop figure on Home (22) and My money (33)
// uses. The text is always the same "GH₵ ••••" (the shop currency symbol from the money formatter,
// "₦ ••••" in Nigeria) whatever the amount, so the length of the number is never leaked; screen
// readers hear "Amount hidden".
export function hiddenAmountText() {
  return t("amounts.hiddenText", { symbol: formatMoneySymbol() });
}

export function HiddenAmount() {
  return (
    <span data-hidden-amount="" role="img" aria-label={t("amounts.hidden")} className="inline-block whitespace-nowrap">
      {hiddenAmountText()}
    </span>
  );
}

// A shop figure: the formatted amount, or the hidden form.
export function Amount({ pesewas, hidden }) {
  return hidden ? <HiddenAmount /> : formatGhs(pesewas);
}

// A sentence with amounts in it ("Sales {sales} − stock {stock} …"): the words stay, each amount is
// formatted, or replaced by the hidden form.
export function amountText(key, amounts, hidden) {
  if (!hidden) return t(key, Object.fromEntries(Object.entries(amounts).map(([name, pesewas]) => [name, formatGhs(pesewas)])));
  const template = t(key, Object.fromEntries(Object.keys(amounts).map((name) => [name, `{${name}}`])));
  return template.split(/(\{\w+\})/).filter(Boolean).map((part, index) => (
    /^\{\w+\}$/.test(part) ? <HiddenAmount key={`${part}${index}`} /> : part
  ));
}

// The sum under the cash-based Estimated profit (My money and the viewer's Home): Sales − returned − stock − other
// costs − corrected = that profit. Returned and corrected are named only when there are any.
export function profitSumText({ sales, returned, stockBought, otherCosts, corrected }, hidden) {
  const amounts = { sales, stock: stockBought, other: otherCosts, ...(returned > 0 && { returned }), ...(corrected > 0 && { corrected }) };
  return amountText(`money.profitSum${returned > 0 ? "Returned" : ""}${corrected > 0 ? "Corrected" : ""}`, amounts, hidden);
}

// The eye button on the title row of 22 and 33: 48px, icon eye / eye-off, the accessible name says
// what a tap does ("Hide amounts" while shown, "Show amounts" while hidden). No navigation. Disabled
// while the setting is still loading.
export function HideAmountsButton({ hidden, onToggle, disabled = false, className = "" }) {
  const Icon = hidden ? EyeOff : Eye;
  return (
    <button
      type="button"
      data-hide-amounts=""
      onClick={onToggle}
      disabled={disabled}
      aria-label={hidden ? t("amounts.show") : t("amounts.hide")}
      className={`grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${className}`}
    >
      <Icon size={26} strokeWidth={2.2} aria-hidden="true" />
    </button>
  );
}
