import assert from "node:assert/strict";
import { sleep, waitFor } from "./edgeApp.js";
import { GOOD_LAYOUT, layoutOf, openWalk, sizeName } from "./roleWalk.js";
import { homeStands, picture, SHOP_CHOICE, withViewerApp } from "./viewerShopsApp.js";

// The other pages of the owner who may only look, with two and with six shops, at the sizes given (view-owner-2 ITEM 4):
// each shows one shop, with the shop dropdown without All shops in or under its title row, and choosing there changes the
// open shop for every page. My money has its own dropdown, with All shops. Two files share it (viewerPages*Edge.test.js).

const CASES = { two: { shops: 2, items: 40 }, six: { shops: 6, items: 40 } };
const LONG_NAME = "Kwabena Ofori-Atta and Daughters Wholesale Provisions";

// How to get to each page that shows one shop: [name, picture, phone, wide].
const side = (route) => (app) => app.evaluate(`document.querySelector('[data-side-row="${route}"]').click()`);
const menu = async (app, row) => { await app.openMenu(); await app.click(row); };
const PAGES = [
  ["Items", true, (app) => app.tab("Items"), side("MyItems")],
  ["Owed", true, (app) => app.tab("Owed"), side("PeopleWhoOweYou")],
  ["Today’s transactions", false, (app) => menu(app, "^Today’s transactions"), side("TodaysTransactions")],
  ["More details", false, (app) => menu(app, "^More details"), side("MoreDetails")],
  ["What sells", false, (app) => app.click("^What sells"), (app) => app.click("^What sells")]
];

export const still = async (app) => {
  let last = null;
  await waitFor(async () => {
    const now = await app.evaluate(`document.querySelector("main").textContent`);
    const same = now === last && !/Loading|Updating/.test(now);
    last = now;
    return same;
  }, "the page to stand still", 30_000);
  await sleep(100);
};

const choice = (app) => app.evaluate(SHOP_CHOICE);

const press = (app) => app.evaluate(`document.querySelector("main [data-shop-dropdown]").click()`);

async function choose(app, wanted) {
  await press(app);
  await waitFor(() => app.evaluate(`(() => { const option = [...document.querySelectorAll("[role=option]")].find((el) => el.textContent.trim() === ${JSON.stringify(wanted)}); if (!option) return false; option.click(); return true; })()`), `the option ${wanted}`);
}

export async function pagesAtSizes(sizes) {
  await withViewerApp(CASES, async (app) => {
    for (const [name, { shops }] of Object.entries(CASES)) {
      for (const size of sizes) {
        const wide = size[0] >= 768;
        await openWalk(app, name, size);
        await homeStands(app);
        for (const [page, pictured, onPhone, onWide] of PAGES) {
          const where = `${page}, ${name}, ${sizeName(size)}`;
          await (wide ? onWide : onPhone)(app);
          await waitFor(async () => (await choice(app)).count === 1, `one shop dropdown on ${where}`);
          await still(app);
          const found = await choice(app);
          assert.equal(found.shown, "Madina", where);
          assert.ok(found.height >= 48, `${where}: 48px`);
          if (wide) assert.ok(found.sameRow, `${where}: in the row of the title`);
          else assert.ok(found.underTitle, `${where}: under the title`);
          assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
          if (wide && page === "Items") assert.equal(await app.evaluate(`document.querySelector("[data-items-count]").textContent`), "40 items", where);
          const file = `${page.toLowerCase().replace(/[^a-z]+/g, "-")}-${name}-${sizeName(size).replace(" ", "-")}`;
          if (pictured) {
            await picture(app, file);
            await picture(app, `${file}-end`, { end: true });
          }
        }
        // Another shop, chosen on a report: the report again, of that shop, and Back goes to More details.
        await press(app);
        const options = await waitFor(() => app.evaluate(`(() => { const all = [...document.querySelectorAll("[data-shop-option]")].map((el) => el.textContent.trim()); return all.length ? all : null; })()`), "the shops to choose from");
        assert.equal(options.length, shops, `${name}: every shop`);
        assert.ok(!options.includes("All shops"), "a page of one shop has no All shops");
        await press(app);
        await choose(app, LONG_NAME);
        await waitFor(async () => { const now = await choice(app); return now.count === 1 && now.shown === LONG_NAME; }, "the page with the other shop", 20_000);
        await still(app);
        assert.match(await app.evaluate(`document.querySelector("main h1").textContent`), /What sells/, "the same page");
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `${name}, ${sizeName(size)}: a long shop name in the dropdown`);
        await app.click("^Back$");
        await waitFor(() => app.evaluate(`/More details/.test(document.querySelector("main h1").textContent)`), "More details behind it");

        // My money: its own dropdown, one, with All shops; the name at the top is what it shows.
        await app.tab("Money");
        await still(app);
        const money = await choice(app);
        assert.deepEqual([money.count, money.shown], [1, LONG_NAME]);
        await choose(app, "All shops");
        await still(app);
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-shop-row]").length >= 2`), "a row for each shop");
        assert.match(await app.evaluate(`(document.querySelector("header, [data-side-nav]") ?? document.body).textContent`), size[0] >= 1280 && !size[2] ? /^All shops/ : /./);
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, `My money, ${name}, ${sizeName(size)}`);
        if (size[0] >= 1024) assert.deepEqual(await app.evaluate(`[...document.querySelectorAll("[data-export]")].map((el) => [el.textContent, el.querySelectorAll("[data-file-slot] svg").length])`), [["Excel", 1], ["CSV", 1]], `My money, ${sizeName(size)}: the download icon stands in its place`);
        const file = `my-money-${name}-${sizeName(size).replace(" ", "-")}`;
        await picture(app, file);
        await picture(app, `${file}-end`, { end: true });
      }
    }
  });
}
