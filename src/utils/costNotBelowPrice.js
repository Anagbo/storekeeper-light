import { toPesewas } from "../lib/money.js";

// rules_global.cost_price_check rule 4: the cost is compared with the selling price in whole pesewas.
// True when the cost is at or above the price. No cost, or no price to compare with, is never a warning.
export function costNotBelowPrice(costPesewas, pricePesewas) {
  if (!Number.isSafeInteger(costPesewas) || costPesewas < 0) return false;
  if (!Number.isSafeInteger(pricePesewas) || pricePesewas <= 0) return false;
  return costPesewas >= pricePesewas;
}

// The same check for typed amount texts (the form fields): a text that is empty or not an amount gives
// no warning; the form's own error says what is wrong with it.
export function amountTextPesewas(text) {
  const clean = typeof text === "string" ? text.trim() : "";
  if (!clean) return null;
  try {
    const pesewas = toPesewas(clean);
    return Number.isSafeInteger(pesewas) ? pesewas : null;
  } catch {
    return null;
  }
}
