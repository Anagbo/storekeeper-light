// Expected money text in tests comes from the app's one formatter, never typed by hand:
// screenMoney(pesewas) is what a screen shows ("₵12,345.00"), sharedMoney(pesewas) what leaves the app
// (WhatsApp, receipts, copied text: "GH₵12,345.00"). A Ghana shop, as the tests seed.
import { formatMoney, formatMoneySymbol, SHARED_MONEY } from "../../src/lib/formatGhs.js";

const GHANA = Object.freeze({ currency: "GHS", currencyExponent: 2 });

export const SCREEN_SYMBOL = formatMoneySymbol(GHANA);
export const SHARED_SYMBOL = formatMoneySymbol(GHANA, SHARED_MONEY);
export const screenMoney = (pesewas) => formatMoney(pesewas, GHANA);
export const sharedMoney = (pesewas) => formatMoney(pesewas, GHANA, SHARED_MONEY);
