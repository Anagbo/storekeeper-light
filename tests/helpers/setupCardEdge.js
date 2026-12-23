// The owner's setup card on Home (rules_global.setup_checklist) in real Edge: the shops, and every state of the card that
// was ever on the page. For setupChecklistEdge.test.js and setupChecklistNeverEdge.test.js.
import { waitFor, withEdgeApp } from "./edgeApp.js";
import { ENV } from "./lookChecks.js";

export const WIDTHS = [[340, 740], [1280, 800]];

const shop = (mode) => `const shopId = await openFreshShop();
  await setPreference("hideAmounts", false);
  await setPreference("sellMode", "${mode}");`;
const CONNECT = `await (await import("./src/sync/connection.js")).rememberConnectedShops([shopId]);`;
const STAFF = (names) => `await db.syncState.put({ key: "staffNames", staff: ${JSON.stringify([{ userId: "u-1", name: "Ama" }, ...names])} });`;
const FINISHED = `${shop("items")}
  await becomeRole(shopId, "owner");
  await createProduct({ name: "Rice", pricePesewas: 1500 });
  await setPreference("momoReceivingNumber", "0241234567");
  ${CONNECT}`;
const seeds = {
  newItems: shop("items"),
  // One item more without a price than the price row is shown for.
  manyUnpriced: `${shop("items")}\nfor (let n = 1; n <= 21; n += 1) await createProduct({ name: "Item " + n });`,
  // Connected, with nobody but the owner on the staff list.
  connected: `${shop("items")}\nawait becomeRole(shopId, "owner");\n${CONNECT}\n${STAFF([])}`,
  numbers: shop("numbers"),
  // Everything but the salesperson, who is optional; in the second one the staff list was never read either.
  finished: `${FINISHED}\n${STAFF([])}`,
  finishedStaffNotKnown: FINISHED,
  finishedNumbers: `${shop("numbers")}\nawait becomeRole(shopId, "owner");\nawait setPreference("paystackPayoutNumber", "0241234567");\n${CONNECT}\n${STAFF([])}`,
  skipped: `${shop("items")}\nawait (await import("./src/pos/setupChecklist.js")).skipSetupChecklist();`,
  salesperson: `${shop("items")}\nawait becomeRole(shopId, "salesperson");`,
  locked: `${shop("items")}
  await becomeRole(shopId, "owner");
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "ownerLock", userId: "u-1", salt: "AAAA", hash: "AAAA", iterations: 1, locked: true, tries: { count: 0, lockedUntil: 0 } });`,
  // One step from finished: the shop is not connected. A staff list was kept, so connecting leaves nothing unknown.
  almost: `${FINISHED.replace(CONNECT, "")}\n${STAFF([{ userId: "u-2", name: "Kofi" }])}`
};

// On every load: the writers the screens use, and the states: the card's progress and rows, or "Home" without a card.
const EACH_LOAD = `
  window.__do = {
    item: (name, pricePesewas) => createProduct({ name, pricePesewas }).then(() => true),
    price: (name, pricePesewas) => db.products.filter((product) => product.name === name).modify({ defaultPricePesewas: pricePesewas }).then(() => true),
    connect: async () => { const { getShopState } = await import("./src/db/shopState.js"); await (await import("./src/sync/connection.js")).rememberConnectedShops([getShopState().shopId]); return true; }
  };
  window.__drawn = [];
  const state = () => {
    const card = document.querySelector("[data-setup-card]");
    if (!card) return document.querySelector("[data-home-sell]") ? "Home" : null;
    const rows = [...card.querySelectorAll("[data-setup-row]")].map((row) => row.textContent.trim() + (row.querySelector("[role=img][aria-label=Done]") ? " (Done)" : ""));
    return [card.querySelector("[data-setup-progress]").textContent, ...rows].join(" | ");
  };
  // __now is kept apart from the list, so emptying the list does not record the state still on the page again.
  window.__now = null;
  // The same for the row of 47: every choice ever drawn as the chosen one, for each time the row came on the page.
  window.__choices = [];
  let choiceRow = null;
  const watchChoice = () => {
    const row = document.querySelector("[data-sell-choice]");
    const chosen = row ? [...row.querySelectorAll("[data-sell-choice-value]")].filter((chip) => chip.getAttribute("aria-pressed") === "true").map((chip) => chip.textContent.trim()).join(" and ") : null;
    if (chosen !== choiceRow && chosen !== null) window.__choices.push(chosen);
    choiceRow = chosen;
  };
  new MutationObserver(() => {
    watchChoice();
    const now = state();
    if (now === window.__now) return;
    window.__now = now;
    if (now !== null) window.__drawn.push(now);
  }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
`;

export const withSetupShops = (run) => withEdgeApp({ seeds, env: ENV, startUp: true, eachLoad: EACH_LOAD }, run);

// Every state drawn since the last call.
export const drawn = (app) => app.evaluate("window.__drawn.splice(0)");
// The same without Home before its card: the card may come with Home's first frame or just after it.
export const cardsDrawn = async (app) => (await drawn(app)).filter((state) => state !== "Home");

export async function until(app, words, what) {
  try {
    await waitFor(async () => (await app.evaluate("window.__now")) === words, `${what}: “${words}”`);
  } catch (error) {
    throw new Error(`${error.message}; drawn: ${JSON.stringify(await app.evaluate("window.__drawn"))}`);
  }
}

export const onHome = (app) => waitFor(() => app.evaluate(`!!document.querySelector("main [data-home-sell]")`), "Home");

// The app's own start (App.jsx) opens the shop first: the bar or the sidebar shows when it is done.
export async function toHome(app) {
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar], [data-side-nav]")`), "the app's start");
  await app.toHome();
  await onHome(app);
}
