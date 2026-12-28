import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";

// rules_global.device_back_key, real Edge at 360x740: chains of screens, the browser's back after each step. Each
// press gives what the on-screen Back gives, the history is as deep as the app's Back stack, and the page is never
// left before the start. Chrome jumps over entries added with no tap, which history.back() from a test does not
// show, so the page also counts every push with no click since the last back or forward: there must be none.

const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const WATCH = `
  let tapped = true;
  window.__pushesWithoutTap = 0;
  addEventListener("popstate", () => { tapped = false; }, true);
  addEventListener("click", () => { tapped = true; }, true);
  const push = history.pushState.bind(history);
  history.pushState = (...args) => { if (!tapped) window.__pushesWithoutTap += 1; return push(...args); };
`;

const CHAIN_SEEDS = {
  base: SEEDS.base,
  // 76 as after a PIN recovery on a new phone: the app starts on it, with a made-up code held in memory.
  recovery: `await setPreference("posSetupCompleted", true);
    const flow = await import("./src/sync/signInFlow.js");
    flow.holdRecoveryCode("TESTCODE1234");
    flow.setStartRoute("RecoveryCode");`
};

// The title of the page showing and of any sheet or dialog over it.
const WHERE = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && !el.closest("[inert]");
  // A page without an h1 (29, a customer) is named by its first heading.
  const page = [...document.querySelectorAll("main h1")].filter(shown).map((el) => el.textContent.trim()).join(",")
    || ([...document.querySelectorAll("[data-page-area] h2")].find(shown)?.textContent.trim() ?? "");
  const over = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter(shown)
    .map((el) => el.querySelector("h2")?.textContent.trim() || el.getAttribute("aria-label") || "dialog").join(",");
  const tab = document.querySelector("[data-tab-bar] [aria-current]")?.getAttribute("data-tab") ?? "";
  return page + " | " + over + " | " + tab;
})()`;
const STATE = `({ depth: history.state?.posDepth ?? 0, length: history.length, here: location.search.includes("case=") && window.__seeded === true, untapped: window.__pushesWithoutTap })`;

test("the browser's back walks every chain back to the start, one screen a press", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: CHAIN_SEEDS, env: ENV, eachLoad: WATCH }, async (app) => {
    const table = [];
    const where = () => app.evaluate(WHERE);

    async function at(expected, label) {
      let now = "";
      const found = await waitFor(async () => {
        now = await where();
        return typeof expected === "string" ? now === expected : expected.test(now);
      }, label, 10_000).catch(() => false);
      assert.ok(found, `${label}: expected ${expected}, shows "${now}"`);
      // The history follows the screen a moment later.
      await sleep(300);
      return now;
    }

    async function check(chain, step, depth) {
      const state = await app.evaluate(STATE);
      table.push(`${chain} | ${step} | ${await where()} | depth ${state.depth} | length ${state.length}`);
      assert.ok(state.here, `${chain}, ${step}: still on the app's page`);
      assert.equal(state.depth, depth, `${chain}, ${step}: history depth`);
      assert.equal(state.untapped, 0, `${chain}, ${step}: no history entry added without a tap`);
    }

    const back = () => app.evaluate("history.back(), true");

    // Opens the app, walks the steps, then presses back once a step. Then walks them again and uses the
    // on-screen control of each screen (where it has one): the same screens.
    async function walk(chain, steps, { prepare, startsOn = /^Sell/ } = {}) {
      for (const how of ["back key", "on screen"]) {
        await app.open("base", 360, 740);
        await prepare?.();
        const seen = [await at(startsOn, `${chain}: the start`)];
        await check(chain, "start", 0);
        for (const [index, step] of steps.entries()) {
          await step.go();
          seen.push(await at(step.shows, `${chain}: ${step.name}`));
          await check(chain, step.name, index + 1);
        }
        for (let index = steps.length - 1; index >= 0; index -= 1) {
          const step = steps[index];
          if (how === "on screen" && step.control) await app.click(step.control);
          else await back();
          const label = `${chain}: ${how} from ${step.name}`;
          await at(seen[index], label);
          await check(chain, `${how} from ${step.name}`, index);
        }
      }
    }

    const tab = (name) => () => app.tab(name);
    const click = (...sources) => async () => {
      for (const source of sources) {
        await app.click(source);
        await sleep(200);
      }
    };
    const menuRow = (row) => async () => {
      await app.openMenu();
      await app.click(row);
    };

    // The account sheet: back closes it, on Home.
    await app.open("base", 360, 740);
    await app.tab("Home");
    const home = await where();
    await app.openMenu();
    await check("Menu", "open", 2);
    await back();
    await at(home, "Menu: back closes the sheet");
    await check("Menu", "closed by back", 1);

    await walk("Home, Settings", [
      { name: "Home", go: tab("Home"), shows: /\| Home$/ },
      { name: "Settings", go: menuRow("^Settings"), shows: /^Settings \|/, control: "^Back$|^Done$" },
      { name: "MoMo payments", go: click("^MoMo payments"), shows: /^MoMo payments \|/, control: "^Back$" }
    ]);

    await walk("Owed", [
      // The loaded list, with its heading: while it loads there is none, and what is seen here is what back must show.
      { name: "Owed", go: tab("Owed"), shows: /^Still owed to you now \|.*PeopleWhoOweYou$/ },
      { name: "Amoto", go: click("^Open Amoto’s details$"), shows: /^What happened \|/, control: "^Back$" },
      { name: "Collect payment", go: click("^Collect$"), shows: /Collect from Amoto/, control: "^Close$" }
    ]);

    await walk("Split", [
      { name: "Review and pay", go: click("^5$", "^Next · "), shows: /Review and/, control: "^Close$" },
      { name: "Split payment", go: click("^Split payment$", "^Next$"), shows: /^Split payment \|/, control: "^Back$" },
      { name: "Who owes", go: click("^Remove Cash$", "^Owe$"), shows: /^Who /, control: "^Back$" },
      { name: "When will they pay?", go: click("^[AK]?Amoto", "^Next"), shows: /^When will/, control: "^Back$" }
      // The keypad (15) is the start of this chain.
    ], { prepare: () => app.sellByAmount(), startsOn: /^Sell \|/ });

    await walk("Sign in", [
      { name: "Settings", go: menuRow("^Settings"), shows: /^Settings \|/, control: "^Back$|^Done$" },
      { name: "Sign in", go: click("^Sign in"), shows: /^Sign in \|/, control: "^Back$" },
      { name: "Forgot your PIN", go: click("^Forgot your PIN"), shows: /^Forgot your PIN \|/, control: "^Back$" }
    ]);

    // A reload starts at the start, with no entry from before left to press through.
    await app.open("base", 360, 740);
    await menuRow("^Settings")();
    await at(/^Settings \|/, "Reload: Settings");
    await click("^MoMo payments")();
    await at(/^MoMo payments \|/, "Reload: MoMo payments");
    await check("Reload", "before", 2);
    await app.evaluate("window.__seeded = false, true");
    await app.send("Page.reload");
    await waitFor(() => app.evaluate("window.__seeded === true && !!document.querySelector('main')").catch(() => false), "the reloaded app");
    await at(/^Sell/, "Reload: after");
    await check("Reload", "after", 0);

    // Edit item with a typed change: the leave question, Stay (the button, then back again), Leave.
    await app.open("base", 360, 740);
    const sell = await at(/^Sell/, "Items: the start");
    await app.tab("Items");
    const items = await at(/^Items \|.*MyItems$/, "Items: My items");
    await click("^Rice")();
    const edit = await at(/^Rice/, "Items: Edit item");
    await app.steps(["type:x"]);
    const question = /not saved/;
    await back();
    await at(question, "Items: back asks");
    await check("Items", "the question", 2);
    await click("^Stay$")();
    await at(edit, "Items: Stay");
    await back();
    await at(question, "Items: back asks again");
    await back();
    await at(edit, "Items: back while asking is Stay");
    await check("Items", "back while asking", 2);
    await back();
    await at(question, "Items: back asks a third time");
    await click("^Leave$")();
    await at(items, "Items: Leave");
    await check("Items", "Leave", 1);
    await back();
    await at(sell, "Items: back from My items");
    await check("Items", "back to the start", 0);

    // 76 has no Back: the press does nothing. Done leaves it, and the history is back at the start.
    await app.open("recovery", 360, 740);
    const code = await at(/recovery code/, "76");
    for (let press = 1; press <= 4; press += 1) {
      await back();
      await sleep(400);
      await at(code, `76: back ${press}`);
    }
    const stays = await app.evaluate(STATE);
    table.push(`76 | back x4 | ${code} | depth ${stays.depth} | length ${stays.length}`);
    assert.ok(stays.here, "76: still on the app's page");
    await app.evaluate(`document.querySelector("[data-written-row] input").click(), true`);
    await click("^Done$")();
    await at(/^(?!.*recovery code)/, "76: Done");
    await check("76", "Done", 0);

    console.log(table.join("\n"));
  });
});
