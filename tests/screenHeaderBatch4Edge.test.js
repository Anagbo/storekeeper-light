import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 4, in real Edge: credit, collecting and paying, at 340, 800 and
// 1280. HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;

const phone = (width) => width < 768;
const WHEN = ["sell:amount", "^5$", "^Next · ", "^Owe$", "^Next$", "^[AK]?Amoto", "^Next"];
const WIDE_WHEN = ["Owed|owe", "Add debt$", "^[AK]?Amoto", "^Next", "^1$", "^0$", "type:Rice", "^Next"];

// steps: from Home on the phone (wideSteps on wide). Each has Back in the bottom row on the phone, so no Back in
// the header there. 55 is not here: the phone shows it as a sheet (batch 9) and wide as the combined sale screen.
const SCREENS = [
  { name: "new-person", title: /^New person$/, steps: ["^Owed$", "Add debt$", "New person"], wideSteps: ["Owed|owe", "Add debt$", "New person"] },
  { name: "when-will-pay", title: /^When will .+ pay\?$/, steps: WHEN, wideSteps: WIDE_WHEN },
  { name: "a-little", title: /^A little at a time$/, steps: [...WHEN, "A little at a time"], wideSteps: [...WIDE_WHEN, "A little at a time"] },
  { name: "manual-debt", title: /^How much do they owe\?$/, steps: ["^Owed$", "Add debt$", "^[AK]?Amoto", "^Next"], wideSteps: ["Owed|owe", "Add debt$", "^[AK]?Amoto", "^Next"] },
  { name: "split-payment", title: /^Split payment$/, steps: ["sell:amount", "^5$", "^Next · ", "^Split payment$", "^Next$"] },
  { name: "collect-pay-part", title: /^Collect from /, steps: ["^Owed$", "^Collect from Amoto", "^Pay part$"], wideSteps: ["Owed|owe", "^Collect( from|$)", "^Pay part$"] }
];
// 29 has no title: Back alone, above the contact card (phone; on wide it is a pane without Back).
const DEBTOR = ["^Owed$", "^Open Amoto’s details$"];

const has = (app, source) => waitFor(() => app.evaluate(source), source);
const titled = (title) => `[...document.querySelectorAll("main h1")].some((h) => h.offsetParent && ${title}.test(h.textContent.trim()))`;

async function reach(app, screen, width, height) {
  await app.open("base", width, height);
  await app.steps(phone(width) ? screen.steps : screen.wideSteps ?? screen.steps);
  await has(app, titled(screen.title));
  await sleep(250);
}

async function shoot(app, name) {
  const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${SHOTS}/${name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
}

test("pictures of the batch 4 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await reach(app, screen, 340, 900);
      await shoot(app, screen.name);
    }
    await app.open("base", 340, 900);
    await app.steps(DEBTOR);
    await has(app, `!!document.querySelector('[data-balance-card]')`);
    await sleep(250);
    await shoot(app, "debtor-detail");
  });
});

test("batch 4 at 340, 800 and 1280: the shared header; no Back in it where Back is in the bottom row", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        const header = await app.evaluate(HEADER_STATE);
        assert.match(header.title, screen.title, `${at}: the same words`);
        const kind = checkHeader(header, at, { back: !phone(width) });
        assert.notEqual(kind, "wrapped", `${at}: one line`);
        const backs = await app.evaluate(`[...document.querySelectorAll('button[aria-label="Back"]')].filter((b) => b.offsetParent).map((b) => b.textContent.trim())`);
        assert.deepEqual(backs, [""], `${at}: one Back, no word`);
      }
    }
  });
});

test("29 at 340: Back is the arrow alone, 48px, above the card; the two headings are shared ones", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("base", 340, 740);
    await app.steps(DEBTOR);
    await has(app, `!!document.querySelector('[data-balance-card]')`);
    await sleep(250);
    const state = await app.evaluate(`(() => {
      const back = document.querySelector('main button[aria-label="Back"]').getBoundingClientRect();
      return {
        back: { width: back.width, height: back.height, bottom: back.bottom }, words: document.querySelector('main button[aria-label="Back"]').textContent.trim(),
        card: document.querySelector('[data-row="debtor-header"]').getBoundingClientRect().top,
        headings: [...document.querySelectorAll("main [data-section-heading]")].map((el) => el.textContent.trim()),
        overflow: document.documentElement.scrollWidth > innerWidth
      };
    })()`);
    assert.equal(state.words, "");
    assert.ok(Math.abs(state.back.width - 48) <= 0.5 && Math.abs(state.back.height - 48) <= 0.5, `48px (${state.back.width} x ${state.back.height})`);
    assert.ok(state.back.bottom <= state.card, "above the contact card");
    assert.ok(state.headings.includes("What happened"), state.headings.join(" | "));
    assert.equal(state.overflow, false);
  });
});
