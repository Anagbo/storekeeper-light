import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sleep, waitFor, withEdgeApp } from "./edgeApp.js";

// The whole app (its real start) with the owner who may only look and a server in the page (viewerServer.js).
const { roles } = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8"));

// He is signed in; `whole`: his shops are loaded before the app is drawn, else they load in front of him.
const seedOf = (whole) => `
  await openFreshShop();
  const auth = await import("./src/sync/auth.js");
  await auth.setApiUrl("http://fake.test");
  ${whole ? `
  const { afterSignIn } = await import("./src/sync/signInFlow.js");
  const { runViewerShops } = await import("./src/sync/viewerShops.js");
  await afterSignIn(await auth.login({ phone: "0244123456", pin: "1234", country: "GH" }));
  await runViewerShops();` : `
  await auth.login({ phone: "0244123456", pin: "1234", country: "GH" });`}`;

// cases: { name: { whole = true, ...what the server starts with (viewerServer.js START) } }.
export function withViewerApp(cases, run) {
  const starts = Object.fromEntries(Object.entries(cases).map(([name, { whole: _whole, ...start }]) => [name, start]));
  const eachLoad = `
    const viewerServer = await import("./tests/helpers/viewerServer.js");
    const asked = new URLSearchParams(location.search);
    if (!asked.has("keep")) viewerServer.forgetViewerServer();
    await viewerServer.startViewerServer(${JSON.stringify(roles.viewer)}, ${JSON.stringify(starts)}[asked.get("case")]);`;
  const seeds = Object.fromEntries(Object.entries(cases).map(([name, { whole = true }]) => [name, seedOf(whole)]));
  return withEdgeApp({ seeds, startUp: true, eachLoad }, run);
}

const NUMBERS = `[...document.querySelectorAll("[data-viewer-card]")].map((card) => [card.dataset.viewerCard, card.querySelector("h2").textContent, card.querySelector("[data-viewer-figure]").textContent])`;

// Home as it stands: its cards, its shops and the name at the top left.
export const homeOf = (app) => app.evaluate(`({
  cards: ${NUMBERS},
  heads: [...document.querySelectorAll("[data-viewer-shops] thead th")].map((head) => head.textContent),
  shops: [...document.querySelectorAll("[data-shop-row]")].map((row) => [row.querySelector("[data-shop-name]").textContent, row.querySelector("[data-shop-line]").textContent.replace(/\\d\\d:\\d\\d/, "TIME")]),
  text: document.querySelector("main").textContent
})`);

// The shop dropdowns of the page: how many, which shop it shows, and where the first stands beside the title.
export const SHOP_CHOICE = `(() => {
  const all = [...document.querySelectorAll("main [data-shop-dropdown]")].filter((el) => el.offsetParent);
  const title = document.querySelector("main h1")?.getBoundingClientRect();
  const box = all[0]?.getBoundingClientRect();
  return { count: all.length, shown: all[0]?.querySelector("[data-shop-current]").textContent, height: box?.height, underTitle: box && (title ? box.top >= title.bottom - 1 : box.top < document.querySelector("main [data-owed-summary]").getBoundingClientRect().top), sameRow: Boolean(box && title) && box.top < title.bottom && box.bottom > title.top };
})()`;

// Waits until Home shows figures and nothing on it is still loading or being brought up to date.
export async function homeStands(app) {
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-viewer-card]") && !/Loading|Updating/.test(document.querySelector("main").textContent)`), "Home with its figures", 30_000);
  await sleep(250);
}

// Pictures only when they are asked for: VIEWER_PICTURES=<folder>. end: scrolled to the end of the page.
export async function picture(app, name, { end = false } = {}) {
  const folder = process.env.VIEWER_PICTURES;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  if (end) await app.evaluate(`(() => { for (const el of document.querySelectorAll("body *")) if (el.scrollHeight > el.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(el).overflowY) && !el.closest("[data-side-nav]")) el.scrollTop = el.scrollHeight; scrollTo(0, document.documentElement.scrollHeight); return true; })()`);
  await sleep(150);
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(folder, `${name}.png`), Buffer.from(data, "base64"));
}
