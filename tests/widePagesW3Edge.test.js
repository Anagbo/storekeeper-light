import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { contrast } from "./helpers/colourContrast.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// rules_global.wide_v2, run W3 (23 Dec 2026), in real Edge: helper lines, the Settings hints, titles, Home's
// actions, cards in two columns, Settings panes 82 and 86, one hint on an empty page, the salesperson's centred
// pages, Next on 15 and the dates on 46. At 1280x720 and 1024x768, and on the phone at 360 where the rule is the same.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const SIZES = { 340: 667, 360: 740, 768: 1024, 1024: 768, 1280: 720, 1920: 1080 };

const START = `localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  await (await import("./src/db/shops.js")).saveShopName("Kejetia shop");
  const { appDb } = await import("./src/db/appDb.js");
  const plan = { capabilities: ${JSON.stringify(ALL)}, limits: {}, planCapabilities: ${JSON.stringify(ALL)}, planId: "any" };
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama", ...plan });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", ...plan }, { replace: true });
  await (await import("./src/sync/auth.js")).loadAuth();`;

const BREAD = `await createProduct({ name: "Bread", pricePesewas: 1500 });`;
const owedTo = (name, amount, days) => `await recordExpense({ amountPesewas: ${amount}, paidAmountPesewas: 0, category: "stock", newSupplier: { name: ${JSON.stringify(name)}, phone: "" }, paidWith: "cash", payBy: new Date(Date.now() + ${days} * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 40 });`;
const seeds = {
  empty: START,
  item: `${START}\n  ${BREAD}`,
  // A new shop, not connected: Home has the setup card with all its rows.
  setup: `await openFreshShop();
  await setPreference("hideAmounts", false);
  await setPreference("sellMode", "items");`,
  suppliers: `${START}\n${owedTo("Late Wholesale", 185000, -4)} ${owedTo("Nana Akosua Frimpomaa-Boateng Wholesale Distributors", 98765432, -120)} ${owedTo("Kofi Traders", 123456789, 25)}`,
  seller: `localStorage.clear(); sessionStorage.clear();
  const shopId = await openFreshShop();
  ${BREAD}
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-2", role: "salesperson", shopIds: [shopId], phone: "+233208765432", name: "Kofi" });
  await rememberShopAccounts([shopId], { userId: "u-2", role: "salesperson" }, { replace: true });
  await (await import("./src/sync/auth.js")).loadAuth();`
};

const settle = async (app) => {
  await sleep(300);
  await app.evaluate(`(document.getAnimations().forEach((a) => { try { a.finish(); } catch {} }), true)`);
};
// The shop at this size, with its bar or sidebar drawn.
async function open(app, shop, width) {
  await app.open(shop, width, SIZES[width]);
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-tab-bar], [data-side-nav]")`), `${width}px: the bar or the sidebar`);
}
async function settings(app, width) {
  if (width < 768) await app.menuRow("Settings");
  else await app.click("^Settings$");
  await waitFor(() => app.evaluate(`document.querySelectorAll("[data-look-hint]").length === 2`), "the two hints");
  await settle(app);
}

// The helper lines in view: size, colour and the fill behind each, as #RRGGBB (a canvas reads any colour form).
const HELPERS = `(() => {
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const rgba = (colour) => { context.clearRect(0, 0, 1, 1); context.fillStyle = colour; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
  const hex = (colour) => "#" + rgba(colour).slice(0, 3).map((part) => part.toString(16).padStart(2, "0")).join("");
  const fill = (el) => { for (let node = el; node; node = node.parentElement) { const colour = getComputedStyle(node).backgroundColor; if (rgba(colour)[3] === 255) return hex(colour); } return "#ffffff"; };
  return [...document.querySelectorAll(".text-helper")].filter((el) => el.getClientRects().length && el.textContent.trim() && !el.closest(".sr-only"))
    .map((el) => ({ text: el.textContent.trim().slice(0, 40), size: getComputedStyle(el).fontSize, colour: hex(getComputedStyle(el).color), fill: fill(el) }));
})()`;
test("helper lines on six screens at 360, 1280 and 1024 are 13px and 4.5:1 or more on what is behind them", { skip, timeout: 600_000 }, async () => {
  const shows = (title) => `[...document.querySelectorAll("main h1")].some((h) => h.textContent.trim() === ${JSON.stringify(title)})`;
  const SCREENS = [
    ["15 Sell by amount", (app) => app.sellByAmount(), `!!document.querySelector("main output")`],
    ["41 New item", (app) => app.steps(["tab:Items", "New item$"]), `!!document.querySelector("[data-cost-helper]")`],
    ["44 Money spent", (app) => app.steps(["tab:Home", "^Money spent"]), shows("Money spent")],
    ["33 My money", (app) => app.tab("Money"), shows("My money")],
    ["46 You owe suppliers", (app) => app.steps(["tab:Money", "See list|^You owe"]), `document.querySelectorAll("[data-supplier]").length === 3`],
    ["47 Settings", (app, width) => settings(app, width), `document.querySelectorAll("[data-look-hint]").length === 2`]
  ];
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    let lowest = { ratio: 21 };
    for (const width of [360, 1280, 1024]) {
      for (const [name, go, ready] of SCREENS) {
        await open(app, "suppliers", width);
        await go(app, width);
        await waitFor(() => app.evaluate(ready), `${width}: ${name}`);
        await settle(app);
        const lines = await app.evaluate(HELPERS);
        assert.ok(lines.length > 0, `${width}: ${name}: it has a helper line`);
        for (const { text, size, colour, fill } of lines) {
          assert.equal(size, "13px", `${width}: ${name}: “${text}”`);
          const ratio = contrast(colour, fill);
          assert.ok(ratio >= 4.5, `${width}: ${name}: “${text}” ${colour} on ${fill} is ${ratio.toFixed(2)}:1`);
          if (ratio < lowest.ratio) lowest = { ratio, colour, fill, text };
        }
      }
    }
    console.log(`lowest contrast ${lowest.ratio.toFixed(2)}:1, ${lowest.colour} on ${lowest.fill}: ${lowest.text}`);
  });
});

// A hint in its real place with these words: the lines it takes, the width of its words and of its place.
const HINT = (id, words) => `(() => {
  const el = document.getElementById("settings-${id}-hint");
  const own = el.textContent;
  ${words ? `el.textContent = ${JSON.stringify(words)};` : ""}
  const range = document.createRange();
  range.selectNodeContents(el);
  const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
  const row = el.parentElement.parentElement;
  const result = { text: el.textContent, size: getComputedStyle(el).fontSize, lines: tops.size, words: Math.round(range.getBoundingClientRect().width), place: Math.round(el.getBoundingClientRect().width), row: Math.round(row.clientWidth), sideBySide: row.lastElementChild.getBoundingClientRect().top < el.getBoundingClientRect().bottom };
  el.textContent = own;
  return result;
})()`;
const WORDS = { colours: "For every phone of this shop.", "export-look": "The colours of the Excel files you download." };

test("the two hints on Settings are 13px and one line", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [340, 360, 1280]) {
      await open(app, "empty", width);
      await settings(app, width);
      for (const id of Object.keys(WORDS)) {
        const hint = await app.evaluate(HINT(id));
        assert.deepEqual([hint.text, hint.size, hint.lines], [WORDS[id], "13px", 1], `${width}px`);
        console.log(`${width} ${id}: ${hint.words}px of words in ${hint.place}px`);
        if (width >= 768) assert.equal(hint.sideBySide, true, `${width}px ${id}: the choice stays beside its label`);
      }
      // Why Colours has its short words: the long ones take two lines on a phone.
      if (width < 768) {
        const long = await app.evaluate(HINT("colours", "The colours of the app, on every phone of this shop."));
        assert.equal(long.lines, 2, `${width}px: the long words of Colours`);
      }
    }
  });
});

// Home with the setup card: the boxes of its first parts and the window.
const HOME = `(() => {
  const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  // How far the icon and the words are from the middle of their button, up or down.
  const offCentre = (selector) => { const el = document.querySelector(selector); const range = document.createRange(); range.selectNodeContents(el); const inner = range.getBoundingClientRect(), outer = el.getBoundingClientRect(); return Math.abs((inner.top + inner.bottom - outer.top - outer.bottom) / 2); };
  return { title: document.querySelector("main h1") ? box("main h1") : null, setup: box("[data-setup-card]"), card: box("[data-block]"), sell: box("[data-home-sell]"), spent: box("button[data-home-spent]"), offCentre: Math.max(offCentre("[data-home-sell]"), offCentre("button[data-home-spent]")), innerHeight };
})()`;
const near = (a, b) => Math.abs(a - b) < 1;
const homeWithSetupCard = async (app, width) => {
  await open(app, "setup", width);
  await app.toHome();
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-setup-card]") && !!document.querySelector("[data-block]")`), `${width}: Home with the setup card`);
};

test("Home at 768, 1024, 1280 and 1920 with the setup card: title, Sell and Money spent in the window, setup card, money card", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV, startUp: true }, async (app) => {
    await homeWithSetupCard(app, 1280);
    for (const width of [768, 1024, 1280, 1920]) {
      await app.send("Emulation.setDeviceMetricsOverride", { width, height: SIZES[width], deviceScaleFactor: 1, mobile: false });
      await settle(app);
      const { title, setup, card, sell, spent, offCentre, innerHeight } = await app.evaluate(HOME);
      assert.ok(near(sell.top, spent.top) && near(sell.height, 64) && near(spent.height, 64), `${width}: the same top, both 64px high (${sell.height}, ${spent.height})`);
      assert.ok(offCentre <= 2, `${width}: icon and words in the middle (${offCentre}px off)`);
      assert.ok(Math.abs(sell.width - spent.width) <= 2, `${width}: the same width (${sell.width}, ${spent.width})`);
      assert.ok(title.bottom <= sell.top && sell.top >= 0 && sell.bottom <= innerHeight, `${width}: under the title, fully inside the window (${sell.top} to ${sell.bottom} of ${innerHeight})`);
      assert.ok(near(setup.top - sell.bottom, 20) && card.top >= setup.bottom, `${width}: then the setup card, then the money card (${sell.bottom}, ${setup.top}, ${setup.bottom}, ${card.top})`);
      assert.ok(near(sell.left, card.left) && near(spent.right, card.right), `${width}: as wide as the cards`);
    }
  });
});

test("Home on the phone at 360 is as it was: setup card, money card, then Sell (a little wider) and Money spent, 56px", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, env: ENV, startUp: true }, async (app) => {
    await homeWithSetupCard(app, 360);
    await settle(app);
    const { setup, card, sell, spent } = await app.evaluate(HOME);
    assert.ok(setup.bottom <= card.top && card.bottom <= sell.top, `the order (${setup.bottom}, ${card.top}, ${card.bottom}, ${sell.top})`);
    assert.ok(near(sell.top, spent.top) && near(sell.height, 56) && near(spent.height, 56), "one row, 56px");
    assert.ok(Math.abs(sell.width / spent.width - 6 / 5) < 0.02, `6 to 5 (${sell.width}, ${spent.width})`);
  });
});

// The cards of an analysis screen: two columns from 1024px, the first card of each at the same top.
const COLUMNS = `(() => {
  const cards = [...document.querySelectorAll("[data-money-cards] > *")].filter((el) => el.getClientRects().length).map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) }; });
  const main = document.querySelector("main");
  return { cards, sideways: main.scrollWidth - main.clientWidth };
})()`;
test("What sells and Customers and sellers at 1280 and 1024: the cards in two columns", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1280, 1024]) {
      for (const name of ["What sells", "Customers and sellers"]) {
        await open(app, "item", width);
        await app.click("^More details$");
        await app.click(`^${name}$`);
        await waitFor(() => app.evaluate(`document.querySelector("main h1")?.textContent.trim() === ${JSON.stringify(name)} && document.querySelectorAll("[data-money-cards] > *").length > 1`), `${width}: ${name}`);
        await settle(app);
        const { cards, sideways } = await app.evaluate(COLUMNS);
        const [first, second] = cards;
        assert.ok(first.top === second.top && second.left > first.right, `${width}: ${name}: the second card is beside the first`);
        assert.equal(new Set(cards.map(({ left }) => left)).size, 2, `${width}: ${name}: two columns`);
        assert.ok(sideways <= 0, `${width}: ${name}: no sideways scroll`);
      }
    }
  });
});

test("Staff and devices and Add a shop at 1280 and 1024: panes, the Settings list stays, no Back", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1280, 1024]) {
      await open(app, "empty", width);
      await settings(app, width);
      for (const [id, name] of [["staff", "Staff and devices"], ["add-shop", "Add a shop"]]) {
        await app.click(`^${name}`);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-settings-pane=${id}]")`), `${width}: the ${name} pane`);
        await settle(app);
        const seen = await app.evaluate(`(() => {
          const shown = (el) => el.getClientRects().length > 0;
          const rows = [...document.querySelectorAll("[data-settings-row]")].filter(shown);
          return {
            title: [...document.querySelectorAll("main h1")].filter(shown).map((h) => h.textContent.trim()),
            rows: rows.map((row) => row.dataset.settingsRow),
            current: rows.filter((row) => row.getAttribute("aria-current") === "true").map((row) => row.dataset.settingsRow),
            beside: document.querySelector("[data-settings-pane]").getBoundingClientRect().left > rows[0].getBoundingClientRect().right,
            back: [...document.querySelectorAll('main [aria-label^="Back"]')].filter(shown).length
          };
        })()`);
        assert.deepEqual(seen, { title: ["Settings"], rows: ["shop", "momo", "backup", "staff", "add-shop"], current: [id], beside: true, back: 0 }, `${width}: ${name}`);
      }
    }
  });
});

// Every line of words on the page that says what to do or that there is nothing yet.
const HINT_LINES = `[...document.querySelectorAll("main [data-empty-hint], main [data-owed-pick], main [data-empty]")].filter((el) => el.getClientRects().length).map((el) => el.textContent.trim())`;
test("an empty shop at 1280 and 1024: Items, Owed, Today’s transactions and You owe suppliers have one hint", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1280, 1024]) {
      await open(app, "empty", width);
      for (const [row, ready] of [["^Items$", "[data-items-none]"], ["^Debtors$", "[data-owed-columns]"], ["^Today’s transactions$", "[data-today-date]"]]) {
        await app.click(row);
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(ready)}) && ${HINT_LINES}.length > 0`), `${width}: ${row}`);
        await settle(app);
        const lines = await app.evaluate(HINT_LINES);
        assert.equal(lines.length, 1, `${width}: ${row}: ${lines.join(" | ")}`);
      }
      assert.equal(await app.evaluate(`!!document.querySelector("[data-owed-detail]")`), false);
      await app.click("^My money$");
      await app.click("See list|^You owe");
      await waitFor(() => app.evaluate(`/You owe suppliers/.test(document.querySelector("main h1")?.textContent) && ${HINT_LINES}.length > 0`), `${width}: 46`);
      assert.equal((await app.evaluate(HINT_LINES)).length, 1, `${width}: 46`);
    }
    // With an item that item is open and there is no hint (rules_global.items_page, 24 Dec 2026; the pane had a line).
    await open(app, "item", 1280);
    await app.click("^Items$");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-pane] [data-delete-item]")`), "39 with an item: it is open");
    assert.deepEqual(await app.evaluate(HINT_LINES), []);
  });
});

test("a salesperson’s Items and Settings at 1280 and 1024: one 640px column in the middle of the page", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1280, 1024]) {
      await open(app, "seller", width);
      for (const [row, selector] of [["^Items$", "[data-items-list]"], ["^Settings$", "[data-settings-pane=shop]"]]) {
        await app.click(row);
        await waitFor(() => app.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), `${width}: ${row}`);
        await settle(app);
        const seen = await app.evaluate(`(() => {
          const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          const header = document.querySelector("main [data-header-bar]").getBoundingClientRect();
          return { width: box.width, off: box.left + box.width / 2 - (header.left + header.width / 2) };
        })()`);
        assert.ok(Math.abs(seen.width - 640) < 1 && Math.abs(seen.off) < 1, `${width}: ${row}: ${JSON.stringify(seen)}`);
      }
    }
  });
});

test("You owe suppliers at 1024, 1280 and 1920: the tag and the date never touch the amount", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1024, 1280, 1920]) {
      await open(app, "suppliers", width);
      await app.click("^My money$");
      await app.click("See list|^You owe");
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-supplier]").length === 3`), `${width}: the suppliers`);
      await settle(app);
      const cards = await app.evaluate(`[...document.querySelectorAll("[data-supplier]")].map((card) => {
        const words = (selector) => { const range = document.createRange(); range.selectNodeContents(card.querySelector(selector)); return range.getBoundingClientRect(); };
        const amount = words("[data-party-amount]");
        return { name: card.dataset.supplier, date: card.querySelector("[data-party-date]").textContent, gaps: ["[data-party-name]", "[data-party-tag]", "[data-party-date]"].map((selector) => Math.round(amount.left - words(selector).right)) };
      })`);
      for (const card of cards) {
        assert.match(card.date, /\d{2}\/\d{2}\/\d{4}$/, `${width}: ${card.name}: its date`);
        assert.ok(card.gaps.every((gap) => gap >= 8), `${width}: ${card.name}: name, tag and date end before the amount: ${card.gaps}`);
      }
    }
  });
});

test("Sell by amount at 1280 and 1024: Next is directly under the Items card, the last sale after it", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const width of [1280, 1024]) {
      await open(app, "item", width);
      await app.sellByAmount();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sell-wide]")`), `${width}: 15`);
      await settle(app);
      const gap = await app.evaluate(`(() => {
        const column = document.querySelector("[data-sell-wide] > div:last-child");
        const next = [...column.querySelectorAll("button")].find((button) => /^Next/.test(button.textContent.trim()));
        return next.getBoundingClientRect().top - column.querySelector("section").getBoundingClientRect().bottom;
      })()`);
      assert.ok(gap >= 8 && gap <= 48, `${width}: ${gap}px between the Items card and Next`);
    }
  });
});

const TITLES = `[...document.querySelectorAll("main h1")].filter((h) => h.getClientRects().length).map((h) => h.textContent.trim())`;
test("a page is titled as its row in the bar or the sidebar: Items at 360, Items and Sell at 1280", { skip, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    await open(app, "item", 360);
    await app.tab("Items");
    await waitFor(() => app.evaluate(`!!document.querySelector("main [data-find-row]")`), "39 on the phone");
    assert.deepEqual(await app.evaluate(TITLES), ["Items"]);
    await open(app, "item", 1280);
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sell-items-wide]")`), "20 on wide");
    assert.deepEqual(await app.evaluate(TITLES), ["Sell"]);
    await app.tab("Items");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-items-columns]")`), "39 on wide");
    assert.deepEqual(await app.evaluate(TITLES), ["Items"]);
  });
});
