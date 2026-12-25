// rules_global.strips (25 Dec 2026): how strong the tint of the card under the strips of a read-only list is, S percent
// of the palette's primary over white. The colour itself is the palette role --color-stripe in styles.css: the browser
// mixes it from --color-primary and --row-stripe, so it is right again by itself whenever a palette is applied.
// The build picks S with VITE_ROW_STRIPE: a whole number, 0 (a white card, and strips with a line) to 15; above 15 is
// 15, anything else is 7.
export const DEFAULT_STRIPE = 7;
export const MAX_STRIPE = 15;

const isWhole = (value) => typeof value === "string" && /^\d+$/.test(value);

export function resolveRowStripe(value) {
  return isWhole(value) ? Math.min(MAX_STRIPE, Number(value)) : DEFAULT_STRIPE;
}

// main.jsx only, before the first draw. styles.css already has the default.
export function applyRowStripe(value, page = document.documentElement) {
  page.style.setProperty("--row-stripe", `${resolveRowStripe(value)}%`);
}

// DEVELOPMENT ONLY (main.jsx calls it behind import.meta.env.DEV, so a production build does not have it):
// ?stripe=N in the address tries a strength on a real phone and is remembered on that phone, like ?palette=.
// ?stripe=default forgets it. An unknown value shows the default and changes nothing.
export function devRowStripe(win = window, built = import.meta.env?.VITE_ROW_STRIPE) {
  const remembered = "dev.stripe";
  const asked = new URLSearchParams(win.location.search).get("stripe");
  // Storage can be blocked; the address still works then.
  try {
    if (asked === null) {
      const kept = win.localStorage.getItem(remembered);
      return isWhole(kept) ? kept : built;
    }
    if (asked === "default") win.localStorage.removeItem(remembered);
    else if (isWhole(asked)) win.localStorage.setItem(remembered, String(resolveRowStripe(asked)));
  } catch {
    if (asked === null) return built;
  }
  return asked;
}
