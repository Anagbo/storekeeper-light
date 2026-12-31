import { amountText } from "./HiddenAmount.jsx";
import "./i18n.js";

// The sum under the cash-based Estimated profit (My money and the viewer's Home): Sales − returned − stock − other
// costs − corrected = that profit. Returned and corrected are named only when there are any. Its own file, because
// HiddenAmount.jsx comes with the first load and these words do not (tests/startTexts.test.js).
export function profitSumText({ sales, returned, stockBought, otherCosts, corrected }, hidden) {
  const amounts = { sales, stock: stockBought, other: otherCosts, ...(returned > 0 && { returned }), ...(corrected > 0 && { corrected }) };
  return amountText(`money.profitSum${returned > 0 ? "Returned" : ""}${corrected > 0 ? "Corrected" : ""}`, amounts, hidden);
}
