// rules_global.home_layout point 5 (20 Dec 2026): where Home shows Today’s transactions on the phone.
// row (default): the last row inside the Today card, opening the list. latest: a card under the actions row with the
// last three transactions of today and See all.
// The build picks it with VITE_HOME_TRANSACTIONS; any other value, or none, is row. Same pattern as saleStrip.js.
export const FALLBACK_HOME_TRANSACTIONS = "row";
const PLACEMENTS = ["row", "latest"];

export function resolveHomeTransactions(value) {
  return PLACEMENTS.includes(value) ? value : FALLBACK_HOME_TRANSACTIONS;
}

export const BUILT_HOME_TRANSACTIONS = resolveHomeTransactions(import.meta.env?.VITE_HOME_TRANSACTIONS);

let current = BUILT_HOME_TRANSACTIONS;
export const homeTransactionsPlacement = () => current;
// main.jsx only, before the first draw.
export function setHomeTransactionsPlacement(value) {
  current = resolveHomeTransactions(value);
}

// DEVELOPMENT ONLY (main.jsx calls it behind import.meta.env.DEV, so a production build does not have it):
// ?homeTransactions=row|latest in the address tries a placement on a real phone and is remembered on that phone.
export function devHomeTransactions(win = window, built = BUILT_HOME_TRANSACTIONS) {
  const remembered = "dev.homeTransactions";
  const asked = new URLSearchParams(win.location.search).get("homeTransactions");
  // Storage can be blocked; the address still works then.
  try {
    if (asked === null) {
      const kept = win.localStorage.getItem(remembered);
      return PLACEMENTS.includes(kept) ? kept : built;
    }
    if (PLACEMENTS.includes(asked)) win.localStorage.setItem(remembered, asked);
  } catch {
    if (asked === null) return built;
  }
  return resolveHomeTransactions(asked);
}
