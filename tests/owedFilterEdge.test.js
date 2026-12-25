import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// SLOW tier. The Owed list (32) with each filter, with people in it and without, in real Edge at 340 and 1280 (owner
// 25 Dec 2026 10:40): one sentence when a filter is empty, the line under the title (wide) counts everybody, and the
// cards that are not tappable have one border and one corner. SHOTS=<folder> keeps a picture of each.
const SHOTS = process.env.SHOTS;
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";

const DAY = 86_400_000;
const shop = (people) => `await openFreshShop();
  const on = (days) => new Date(Date.now() + days * ${DAY}).toISOString().slice(0, 10);
  for (const [name, amountPesewas, days] of ${JSON.stringify(people)}) await recordCreditSale({ name, phone: "", amountPesewas, dueDate: on(days), now: Date.now() - 40 * ${DAY} });`;
const LATE = ["Abena Konadu", 1250, -12];
const SOON = ["Kojo Mensah", 2700, 3];
const LATER = ["Esi Owusu", 900, 30];
const SEEDS = { all: shop([LATE, SOON, LATER]), soonOnly: shop([SOON]), lateOnly: shop([LATE]), nobody: shop([]) };

const NOBODY = "No debts yet. Tap Add debt when someone buys on credit.";
// [seed, filter, the people listed, the words when nobody is, the line under the title, the picture]
const CASES = [
  ["all", "all", 3, null, "3 people · 1 late", "all-with"],
  ["all", "late", 1, null, "3 people · 1 late", "late-with"],
  ["all", "soon", 1, null, "3 people · 1 late", "due-soon-with"],
  ["soonOnly", "late", 0, "No late debts right now.", "1 person · 0 late", "late-without"],
  ["lateOnly", "soon", 0, "No due soon debts right now.", "1 person · 1 late", "due-soon-without"],
  // Nobody owes at all: the empty line of the contract, whichever filter is on, no card.
  ["nobody", "all", 0, NOBODY, "0 people · 0 late", "all-without"],
  ["nobody", "late", 0, NOBODY, "0 people · 0 late", "nobody-late"],
  ["nobody", "soon", 0, NOBODY, "0 people · 0 late", "nobody-due-soon"]
];

const STATE = `(() => {
  const main = document.querySelector("main");
  const shown = (selector) => [...main.querySelectorAll(selector)].filter((el) => el.getClientRects().length);
  const words = (el) => el?.textContent.replace(/\\s+/g, " ").trim() ?? null;
  const look = (el) => {
    if (!el) return null;
    const { borderTopWidth, borderTopColor, borderTopLeftRadius } = getComputedStyle(el);
    return [borderTopWidth, borderTopColor, borderTopLeftRadius];
  };
  const card = shown("section").find((el) => el.querySelector(":scope > svg") && !el.querySelector("[data-owed-person]"));
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    selected: shown("[data-owed-filter][aria-selected=true]").map((el) => el.dataset.owedFilter),
    chips: Object.fromEntries(shown("[data-owed-filter]").map((el) => [el.dataset.owedFilter, words(el.querySelector("[data-count-tile-number]"))])),
    people: shown("[data-owed-person]").length,
    line: words(shown("[data-owed-count]")[0]),
    sentences: [...(card?.querySelectorAll("p") ?? []), ...shown("[data-empty-hint]")].map(words),
    pick: words(shown("[data-owed-pick]")[0]),
    looks: {
      "search box": look(shown("input")[0]?.closest("label")), "chip, selected": look(shown("[data-owed-filter][aria-selected=true]")[0]), "chip, not selected": look(shown("[data-owed-filter][aria-selected=false]")[0]),
      "Add debt panel": look(shown("[data-owed-summary]")[0]), "Add debt button": look(shown("[data-owed-add] button")[0]), "empty card": look(card),
      "card on the right": look(shown("[data-owed-detail]")[0]), "person row, chosen": look(shown("[data-owed-row][aria-current]")[0]), "person row": look(shown("[data-owed-row]:not([aria-current]), article[data-owed-person]:not(:has([data-owed-row]))")[0])
    }
  };
})()`;

for (const [width, height] of [[340, 1000], [1280, 900]]) {
  test(`Owed at ${width}px: All, Late and Due soon, with people and without`, { skip, timeout: 200_000 }, async (t) => {
    await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
      const looks = {};
      const faults = [];
      for (const [seed, filter, people, sentence, line, picture] of CASES) {
        const at = `${width}px, ${seed}, ${filter}`;
        await app.open(seed, width, height);
        await app.tab("Owed");
        await waitFor(() => app.evaluate(`!!document.querySelector("main [data-count-tile-number]")`), `${at}: the chips`);
        assert.deepEqual((await app.evaluate(STATE)).selected, ["all"], `${at}: the screen opens on All`);
        await app.evaluate(`document.querySelector("main [data-owed-filter=${filter}]").click()`);
        await waitFor(async () => (await app.evaluate(STATE)).selected[0] === filter, `${at}: the filter`);
        await sleep(300);
        if (SHOTS) {
          mkdirSync(SHOTS, { recursive: true });
          const { data } = await app.send("Page.captureScreenshot", { format: "png" });
          writeFileSync(join(SHOTS, `${picture}-${width}.png`), Buffer.from(data, "base64"));
        }
        const state = await app.evaluate(STATE);
        for (const [name, look] of Object.entries(state.looks)) if (look) looks[name] ??= look.join(" ");
        const check = (what, seen, wanted) => { if (JSON.stringify(seen) !== JSON.stringify(wanted)) faults.push(`${at}: ${what}: ${JSON.stringify(seen)}, wanted ${JSON.stringify(wanted)}`); };
        check("sideways scroll", state.sideways <= 0, true);
        check("the people listed", state.people, people);
        check("the sentences", state.sentences, sentence ? [sentence] : []);
        // The phone has no such line.
        check("the line under the title", state.line, width === 1280 ? line : null);
        if (width === 1280) check("the line and the All and Late chips", state.line?.match(/\d+/g), [state.chips.all, state.chips.late]);
        const empty = state.looks["empty card"];
        check("the empty card", !!empty, !!sentence && seed !== "nobody");
        if (empty) check("border and corner of the empty card", [empty[0], empty[2], empty[1]], ["1px", "20px", "rgb(226, 232, 240)"]);
        if (empty && width === 1280) {
          check("the card on the right", state.pick, "Pick a person to see what they owe.");
          check("one border and one corner", state.looks["card on the right"], empty);
        }
      }
      for (const [name, look] of Object.entries(looks)) t.diagnostic(`${width}px, ${name}: ${look}`);
      assert.deepEqual(faults, []);
    });
  });
}
