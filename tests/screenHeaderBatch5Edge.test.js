import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 5, in real Edge: the MoMo screens at 340, 800 and 1280.
// "Payment not completed" is not here: the app has no way to it yet (screenHeaderBatch5.test.js draws it).
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;

const MOMO_SEEDS = { ...SEEDS, momo: `${SEEDS.base}
    await setPreference("momoReceivingNumber", "0241234567");
    await setPreference("momoReceivingNetwork", "MTN");` };

const phone = (width) => width < 768;
const CHOICE = ["sell:amount", "^5$", "^Next · ", "^MoMo$", "^Next$"];
const WIDE_CHOICE = ["Owed|owe", "^Collect( from|$)", "^Pay part$", "^5$", "^MoMo$", "^Next$"];
const SETUP = ["^Phone request"];
const REQUEST = [...SETUP, "Save and verify"];

// steps: what follows the MoMo choice. back: whether the header has Back, on the phone and on wide.
const SCREENS = [
  { name: "momo-choice", title: /^MoMo payment$/, after: [], back: [true, true] },
  { name: "momo-direct", title: /^Customer sends$/, after: ["Customer sends to my number"], back: [false, true] },
  { name: "momo-setup", title: /^Receive MoMo payments$/, after: SETUP, back: [true, true] },
  { name: "momo-request", title: /^MoMo payment$/, after: REQUEST, back: [true, true], shows: "Send request" },
  { name: "momo-waiting", title: /^Waiting for customer$/, after: [...REQUEST, "Send request"], back: [false, false] },
  { name: "momo-code", title: /^Enter the code$/, after: [...REQUEST, "^Network Telecel$", "Send request"], back: [true, true] }
];
const SETTINGS = ["menu:open", "^Settings", "^MoMo payments"];

const has = (app, source) => waitFor(() => app.evaluate(source), source);
const titled = (title) => `[...document.querySelectorAll("main h1")].some((h) => h.offsetParent && ${title}.test(h.textContent.trim()))`;
const HEADINGS = `[...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].filter((el) => el.offsetParent).map((el) => ({ words: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))`;

async function reach(app, screen, width, height) {
  await app.open("momo", width, height);
  await app.steps([...(phone(width) ? CHOICE : WIDE_CHOICE), ...screen.after]);
  await has(app, titled(screen.title));
  if (screen.shows) await app.shows(screen.shows);
  await sleep(250);
}

async function shoot(app, name) {
  const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(`${SHOTS}/${name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
}

test("pictures of the batch 5 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await reach(app, screen, 340, 900);
      await shoot(app, screen.name);
    }
    await app.open("momo", 340, 900);
    await app.steps(SETTINGS);
    await has(app, titled(/^MoMo payments$/));
    await sleep(250);
    await shoot(app, "momo-settings");
  });
});

test("batch 5 at 340, 800 and 1280: the shared header and headings on the MoMo screens", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: MOMO_SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        const header = await app.evaluate(HEADER_STATE);
        assert.match(header.title, screen.title, `${at}: the same words`);
        const back = screen.back[phone(width) ? 0 : 1];
        // "Receive MoMo payments" is too long for one line beside Back at 340: two lines from the left (checkHeader).
        const kind = checkHeader(header, at, { back });
        assert.equal(kind === "wrapped", screen.name === "momo-setup" && width === 340, `${at}: ${kind}`);
        for (const heading of await app.evaluate(HEADINGS)) assert.ok(heading.size >= 17, `${at}: ${heading.words} is ${heading.size}px`);
      }
      const at = `momo-settings ${width}`;
      await app.open("momo", width, height);
      // Wide: Settings is a sidebar (rail) row, not in the account sheet.
      await app.steps(phone(width) ? SETTINGS : SETTINGS.slice(1));
      await has(app, `[...document.querySelectorAll("main [data-section-heading]")].some((el) => el.offsetParent)`);
      await sleep(250);
      // On wide the Settings pane draws its own title (batch 13): no shared header there yet.
      if (phone(width)) checkHeader(await app.evaluate(HEADER_STATE), at);
      const headings = await app.evaluate(HEADINGS);
      // screen_hierarchy: on wide the Settings pane's own title is a card title too.
      assert.deepEqual(headings.map((heading) => heading.words), [...(phone(width) ? [] : ["MoMo payments"]), "Customer sends to my number", "Phone request", "When I tap MoMo"], at);
      assert.ok(headings.every((heading) => heading.size >= 17), `${at}: 17px or larger`);
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing overflows`);
    }
  });
});
