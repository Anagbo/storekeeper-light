import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV, SEEDS } from "./helpers/lookChecks.js";
import { HEADER_STATE, checkHeader } from "./helpers/screenHeader.js";

// rules_global.screen_hierarchy, roll-out batch 6, in real Edge: My plan and its payment screens at 340, 800 and
// 1280. "Plan paid" is not here: only the server confirms a payment (screenHeaderBatch6.test.js draws it).
// HEADER_SHOTS_DIR=<folder> saves pictures at 340 (HEADER_SHOTS_NAME names the set).
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;

const phone = (width) => width < 768;
const SETTINGS = ["menu:open", "^Settings", "^My plan"];
const PAY = ["^Pay now"];

// after: what follows My plan. back: whether the header has Back.
const SCREENS = [
  { name: "my-plan", title: /^My plan$/, after: [], back: true },
  { name: "plan-pay-method", title: /^Pay for my plan$/, after: PAY, back: true },
  { name: "plan-pay-cash", title: /^Pay cash$/, after: [...PAY, "^Cash"], back: true },
  { name: "plan-pay-momo", title: /^Send to StoreKeeper$/, after: [...PAY, "^Mobile money"], back: true },
  { name: "plan-pay-phone", title: /^Phone request$/, after: [...PAY, "^Phone request"], back: true },
  { name: "plan-result-waiting", title: /^Waiting to confirm$/, after: [...PAY, "^Cash", "I gave the cash"], back: false }
];
// Wide: My plan is the Settings pane (its title is batch 13) and Pay for my plan a dialog (batch 9).
const PANE = new Set(["my-plan", "plan-pay-method"]);

const has = (app, source) => waitFor(() => app.evaluate(source), source);
const titled = (title) => `[...document.querySelectorAll("main h1")].some((h) => h.offsetParent && ${title}.test(h.textContent.trim()))`;
const HEADINGS = `[...document.querySelectorAll("main [data-section-heading], main [data-card-title]")].filter((el) => el.offsetParent).map((el) => ({ words: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize) }))`;
const WORDS = { "my-plan": ["Shop plan", "Payments"], "plan-pay-method": ["How do you want to pay?"], "plan-pay-cash": ["Show this code to the agent"], "plan-pay-momo": [], "plan-pay-phone": [], "plan-result-waiting": ["We have your payment details"] };

async function reach(app, screen, width, height) {
  await app.open("base", width, height);
  // Wide: Settings is a sidebar (rail) row, not in the account sheet.
  await app.steps([...(phone(width) ? SETTINGS : SETTINGS.slice(1)), ...screen.after]);
  if (phone(width) || !PANE.has(screen.name)) await has(app, titled(screen.title));
  else await has(app, `[...document.querySelectorAll("[data-section-heading]")].some((el) => el.offsetParent)`);
  await sleep(250);
}

test("pictures of the batch 6 screens at 340", { skip: skip || (!SHOTS && "no HEADER_SHOTS_DIR"), timeout: 600_000 }, async () => {
  mkdirSync(SHOTS, { recursive: true });
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const screen of SCREENS) {
      await reach(app, screen, 340, 900);
      const { data } = await app.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(`${SHOTS}/${screen.name}-340-${process.env.HEADER_SHOTS_NAME ?? "after"}.png`, Buffer.from(data, "base64"));
    }
  });
});

test("batch 6 at 340, 800 and 1280: the shared header and headings on the plan screens", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of [[340, 740], [800, 1000], [1280, 800]]) {
      for (const screen of SCREENS) {
        const at = `${screen.name} ${width}`;
        await reach(app, screen, width, height);
        if (phone(width) || !PANE.has(screen.name)) {
          const header = await app.evaluate(HEADER_STATE);
          assert.match(header.title, screen.title, `${at}: the same words`);
          checkHeader(header, at, { back: screen.back });
        }
        // The wide dialog is outside main: it has its section heading and no shared header yet.
        const where = !phone(width) && screen.name === "plan-pay-method" ? HEADINGS.replaceAll("main ", "[role=dialog] ") : HEADINGS;
        const headings = await app.evaluate(where);
        // screen_hierarchy: on wide the My plan pane's own title is a card title too.
        const paneTitle = !phone(width) && screen.name === "my-plan" ? ["My plan"] : [];
        assert.deepEqual(headings.map((heading) => heading.words), [...paneTitle, ...WORDS[screen.name]], at);
        assert.ok(headings.every((heading) => heading.size >= 17), `${at}: 17px or larger`);
        assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing overflows`);
      }
    }
  });
});
