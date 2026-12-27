import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.owner_lock in a real browser, through the app's own start (App.jsx), at 340px and wide: the lock after
// the page is closed and opened again; the first draw; Back and Forward through the page's history; a second tab. Also
// the marker Locked and the Change and Remove sheets: they fit, also beside a long shop name and a sync mark.
// SHOTS=<folder> keeps pictures.
const SHOTS = process.env.SHOTS;
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const PIN = "4821";
const WAIT_MS = 10_000;

const owner = (name) => `
  const shopId = await openFreshShop();
  await createProduct({ name: "Rice", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 700 });
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.meta.put({ key: "auth", refreshToken: "r-1", refreshExpiresAt: Date.now() + 9e8, userId: "u-1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: ${JSON.stringify(name)} });
  await rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  const { loadAuth } = await import("./src/sync/auth.js");
  await loadAuth();
`;
const seeds = {
  owner: owner("Ama"),
  long: `${owner("Akosua Owusu-Agyemang Boatemaa")}
  const { saveShopName } = await import("./src/db/shops.js");
  await saveShopName("Nana Akosua Enterprise and Sons");
  await db.syncRejected.add({ recordId: "sig-1", table: "signatures", reason: "conflict", at: Date.now() });`
};

// What only an unlocked owner sees.
const OWNER_THINGS = `[...document.querySelectorAll('[data-tab="MyMoney"], [data-side-row="MyMoney"], [data-side-row="MoreDetails"], [data-account-row="MoreDetails"], [data-menu-account-action="sign-out"], [data-account-row="sign-out"], [data-lock-pin-open]')].map((el) => el.outerHTML.slice(0, 80)).concat(/My money|More details|Estimated profit|Money left/.test(document.body?.innerText ?? "") ? ["the words of an owner screen"] : [])`;

// On every load, before the app draws: every change of the page is watched for an owner thing. With slowLock in the
// session store the first read of the lock takes a second, so a screen drawn before the lock is read would be seen.
const eachLoad = `
  window.__ownerSeen = [];
  window.__lockRead = false;
  const look = () => { for (const seen of ${OWNER_THINGS}) window.__ownerSeen.push((window.__lockRead ? "after" : "before") + " the lock was read: " + seen); };
  new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  const { appDb: lockDb } = await import("./src/db/appDb.js");
  const read = lockDb.meta.get.bind(lockDb.meta);
  let slow = sessionStorage.getItem("slowLock") === "1";
  lockDb.meta.get = (key) => {
    if (key !== "ownerLock" || !slow) return read(key);
    slow = false;
    return new Promise((resolve) => setTimeout(resolve, 1000)).then(() => { window.__lockRead = true; return read(key); });
  };
`;

const SHEET = `document.querySelector('[role="dialog"][aria-labelledby="owner-lock-title"]')`;
const ON_SELL = `!!document.querySelector('[role="radio"][aria-label="Sell by amount"]')`;
const UNLOCK_SHOWN = `!!document.querySelector('[data-header-lock], [data-side-lock="unlock"]')`;

// The steps a test does on the app, at one width.
function steps(app, width) {
  const wide = width >= 768;
  const is = (expression, when, ms = WAIT_MS) => waitFor(() => app.evaluate(expression).catch(() => false), `${width}px: ${when}`, ms);
  const click = (selector, when = selector) => is(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.focus(); el.click(); return true; })()`, when);
  const focus = (id) => is(`(() => { const input = document.getElementById("${id}"); if (!input || input.disabled) return false; input.focus(); return document.activeElement === input; })()`, id);
  const typePin = async (id, pin) => { await focus(id); await app.type(pin); };
  const lockRow = async (row) => {
    if (!wide) await app.openMenu();
    await click(wide ? `[data-side-lock="${row}"]` : `[data-account-row="${row}"]`, `the ${row} row`);
  };
  const self = {
    is, click, typePin, lockRow,
    async lockFirstTime() {
      await lockRow("lock");
      await typePin("owner-lock-pin", PIN);
      await typePin("owner-lock-pin-again", PIN);
      await app.click("^Save and lock$");
      await self.locked("after Save and lock");
    },
    async unlock() {
      await lockRow("unlock");
      await typePin("owner-lock-pin", PIN);
      await is(`!${SHEET} && !(${UNLOCK_SHOWN})`, "unlocked");
    },
    async locked(when) {
      try {
        await is(`${ON_SELL} && ${UNLOCK_SHOWN}`, `${when}: Sell, locked`);
      } catch (error) {
        throw new Error(`${error.message}; the page shows: ${await app.evaluate(`location.href + " " + JSON.stringify(history.state) + " " + (document.body?.innerText ?? "").slice(0, 300)`).catch((reason) => reason.message)}`);
      }
      assert.deepEqual(await app.evaluate(OWNER_THINGS), [], `${width}px, ${when}`);
    },
    async openMoney() {
      await app.tab("Money");
      await is(`/My money/.test(document.querySelector("main").innerText)`, "My money");
    },
    async settings() {
      if (wide) await click('[data-side-row="SettingsProfitTools"]');
      else await app.menuRow("Settings");
      await is(`!!document.querySelector("[data-settings-account]")`, "Settings");
    },
    async shot(name) {
      if (!SHOTS) return;
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(SHOTS, `${name}-${width}.png`), Buffer.from(data, "base64"));
    }
  };
  return self;
}

for (const [width, height] of [[340, 640], [1280, 800]]) {
  test(`${width}px: closed and opened again, the first draw, and Back and Forward: still locked`, { skip: SKIP, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds, startUp: true, eachLoad }, async (app) => {
      const on = steps(app, width);
      await app.open("owner", width, height);
      // From here the address keeps the phone's data on every load (no seed runs again).
      await app.reload();
      await on.is(ON_SELL, "the start");
      assert.equal(await app.evaluate(UNLOCK_SHOWN), false);
      await on.openMoney();
      assert.ok((await app.evaluate("window.__ownerSeen.length")) > 0, "the watcher sees the owner's screens of an unlocked phone");
      await on.settings();
      await on.lockFirstTime();

      // Loaded again with a slow read of the lock: nothing of the owner is drawn before it or after it.
      await app.evaluate(`sessionStorage.setItem("slowLock", "1"), true`);
      const slowStart = Date.now();
      await app.reload();
      await on.locked("after a reload");
      assert.ok(Date.now() - slowStart >= 1000, "the read was slow");
      assert.deepEqual(await app.evaluate("[window.__lockRead, window.__ownerSeen]"), [true, []], "the first draw is locked, and so is every one after it");
      await app.evaluate(`sessionStorage.removeItem("slowLock"), true`);

      // The page is closed, and the app opened again.
      const address = await app.evaluate("location.href");
      await app.send("Page.navigate", { url: "about:blank" });
      await on.is(`location.href === "about:blank"`, "the page closed");
      await app.send("Page.navigate", { url: address });
      await on.is("window.__seeded === true", "the app started again", 60_000);
      await on.locked("opened again");
      assert.deepEqual(await app.evaluate("window.__ownerSeen"), [], "opened again: nothing of the owner was drawn");

      // Unlocked, through two owner screens, and locked from the second: Back and Forward.
      await on.unlock();
      await on.openMoney();
      await on.settings();
      await on.lockRow("lock");
      await on.locked("locked from Settings");
      await app.evaluate("window.__ownerSeen = [], true");
      const step = (way) => app.evaluate(`setTimeout(() => history.${way}(), 0), true`).catch(() => {});
      // On Sell there is nothing to go back to: Back leaves the app, as it does on an installed app.
      await step("back");
      await on.is(`location.href === "about:blank"`, "Back leaves the app");
      await step("forward");
      await on.is("window.__seeded === true", "Forward", 60_000);
      await on.locked("Forward");
      // Once more: the entry the app had pushed before it locked. The app leaves from it (it is at its root there);
      // whatever shows, it is nothing of the owner.
      await step("forward");
      await app.evaluate("new Promise((resolve) => setTimeout(() => resolve(true), 1000))").catch(() => {});
      assert.deepEqual(await app.evaluate(`[${OWNER_THINGS}, window.__ownerSeen ?? []]`), [[], []], "a second Forward");
      await app.send("Page.navigate", { url: address });
      await on.is("window.__seeded === true", "the app once more", 60_000);
      await on.locked("once more");
      // From a screen of the locked phone Back goes to Sell.
      await app.tab("Home");
      await on.is(`/Total owed|Money in/.test(document.querySelector("main").innerText)`, "Home");
      await step("back");
      await on.locked("Back from Home");
      assert.deepEqual(await app.evaluate("window.__ownerSeen"), [], "Back and Forward: nothing of the owner was drawn");
    });
  });

  test(`${width}px: a second tab locks and this tab's owner screen closes; Unlock here opens the other`, { skip: SKIP, timeout: 300_000 }, async () => {
    await withEdgeApp({ seeds, startUp: true, eachLoad }, async (app) => {
      const on = steps(app, width);
      await app.open("owner", width, height);
      await app.reload();
      await on.is(ON_SELL, "the start");
      await on.lockFirstTime();
      await on.unlock();
      await on.openMoney();

      // The second tab, opened by this one so that the test can reach its page.
      await app.send("Runtime.evaluate", { expression: "window.__second = window.open(location.href), true", userGesture: true });
      const OTHER = "window.__second.document";
      await on.is(`window.__second.__seeded === true && !!${OTHER}.querySelector("[data-side-lock], [data-account-button]")`, "the second tab's app", 60_000);
      await on.is(`(() => {
        const row = ${OTHER}.querySelector('[data-side-lock="lock"], [data-account-row="lock"]');
        if (row) { row.click(); return true; }
        if (!${OTHER}.querySelector("[data-account-sheet]")) ${OTHER}.querySelector("[data-account-button]")?.click();
        return false;
      })()`, "Lock in the second tab");
      await on.is(`!!${OTHER}.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "the second tab is locked");
      await on.locked("the second tab locked");
      const step = (way) => app.evaluate(`setTimeout(() => history.${way}(), 0), true`).catch(() => {});
      await app.tab("Home");
      await on.is(`/Total owed|Money in/.test(document.querySelector("main").innerText)`, "Home");
      await step("back");
      await on.locked("Back in this tab");

      await on.unlock();
      await on.is(`!${OTHER}.querySelector('[data-header-lock], [data-side-lock="unlock"]')`, "the second tab is unlocked too");
      await app.evaluate("window.__second.close(), true");
    });
  });
}

// The header's parts in their order, what overlaps or leaves the screen, and the marker.
const MARK = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const header = document.querySelector("[data-pos-header]");
  const parts = header ? [...header.firstElementChild.children].map(box) : [];
  const mark = document.querySelector("[data-locked-mark]");
  const place = mark?.closest("[data-account-sheet] aside, [data-side-nav]");
  return {
    page: document.documentElement.scrollWidth <= innerWidth,
    header: header ? box(header).height : null,
    apart: parts.every((part, index) => part.left >= 0 && part.right <= innerWidth + 0.5 && (index === 0 || part.left >= parts[index - 1].right - 0.5)),
    shop: parts[0]?.width ?? null,
    lock: header?.querySelector("[data-header-lock] svg") ? box(header.querySelector("[data-header-lock] svg")).width : null,
    mark: mark ? { words: mark.textContent.trim(), icon: !!mark.querySelector("svg"), size: parseFloat(getComputedStyle(mark).fontSize), inside: box(mark).left >= box(place).left && box(mark).right <= box(place).right && mark.scrollWidth <= mark.clientWidth + 1, seen: mark.contains(document.elementFromPoint(box(mark).left + box(mark).width / 2, box(mark).bottom - 6)) } : null
  };
})()`;
const FIT = `(() => {
  const sheet = ${SHEET};
  const box = sheet.getBoundingClientRect();
  return {
    inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight + 0.5,
    page: document.documentElement.scrollWidth <= innerWidth,
    wider: [...sheet.querySelectorAll("*")].filter((el) => el.tagName !== "INPUT" && el.getClientRects().length && (el.getBoundingClientRect().right > box.right + 0.5 || el.tagName === "BUTTON" && el.scrollWidth > el.clientWidth + 1)).length,
    small: [...sheet.querySelectorAll("button")].filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => el.textContent),
    // Helper lines are 13px (wide_v2, 23 Dec 2026): the shared text-helper class.
    sizes: [...new Set([...sheet.querySelectorAll("h2, p:not(.text-helper), label, button")].map((el) => getComputedStyle(el).fontSize))].filter((size) => parseFloat(size) < 15 || size === "16px")
  };
})()`;
const GOOD = { inside: true, page: true, wider: 0, small: [], sizes: [] };

test("the marker Locked and the Change and Remove sheets fit at 340, 768 and 1280, with long names and Not sent", { skip: SKIP, timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds, startUp: true }, async (app) => {
    for (const [width, height] of [[340, 640], [768, 700], [1280, 800]]) {
      const on = steps(app, width);
      const phone = width === 340;
      await app.open("long", width, height);
      await on.is(`${ON_SELL} && !!document.querySelector('[data-sync-chip="notSent"]')`, "the start, with Not sent");
      await on.lockFirstTime();
      if (phone) await app.openMenu();
      await on.is(`!!document.querySelector("[data-locked-mark]")`, "the marker");
      const mark = await app.evaluate(MARK);
      await on.shot("marker");
      assert.deepEqual(mark.mark, { words: "Locked", icon: true, size: 17, inside: true, seen: true }, `${width}px`);
      assert.equal(mark.page, true, `${width}px: nothing wider than the screen`);
      if (phone) {
        assert.deepEqual([mark.header, mark.apart, mark.lock], [56, true, 20], JSON.stringify(mark));
        assert.ok(mark.shop >= 48, `the shop name keeps ${mark.shop}px`);
        await app.evaluate("history.back(), true");
        await on.is(`!document.querySelector("[data-account-sheet]")`, "the sheet closes");
        await on.shot("header");
      }
      // Not sent: the words are there, the tap opens nothing.
      await on.click('[data-sync-chip="notSent"]');
      await app.evaluate("new Promise((resolve) => setTimeout(() => resolve(true), 300))");
      await on.locked("a tap on Not sent");

      await on.unlock();
      await on.settings();
      for (const [kind, heading] of [["change", "Change lock PIN"], ["remove", "Remove the lock PIN?"]]) {
        await on.click(`[data-lock-pin-open="${kind}"]`);
        await on.is(`${SHEET}?.innerText.includes(${JSON.stringify(heading)})`, `the ${kind} sheet`);
        await on.is(`document.activeElement?.id === "owner-lock-your-pin"`, "Your lock PIN has the focus");
        assert.deepEqual(await app.evaluate(FIT), GOOD, `${width}px: the ${kind} sheet`);
        await on.shot(kind);
        // Change is a form (the X only); Remove is a question and keeps its Cancel (sheet_no_back).
        if (kind === "change") await on.click("[data-owner-lock-change] [data-sheet-header] button");
        else await app.click("^Cancel$");
        await on.is(`!${SHEET} && document.activeElement?.getAttribute("data-lock-pin-open") === "${kind}"`, `${kind}: the focus goes back to its button`);
      }
      const buttons = await app.evaluate(`[...document.querySelectorAll("[data-lock-pin-open]")].map((b) => { const r = b.getBoundingClientRect(); return { height: r.height, fits: b.scrollWidth <= b.clientWidth + 1 && r.left >= 0 && r.right <= innerWidth }; })`);
      assert.ok(buttons.length === 2 && buttons.every((button) => button.fits && button.height >= 48), `${width}px: ${JSON.stringify(buttons)}`);
      await on.shot("settings");
      // Change, then Remove, through the sheets: a wrong PIN is refused first.
      await on.click('[data-lock-pin-open="remove"]');
      const remove = () => on.click('[data-owner-lock-remove] button[type="submit"]', "Remove");
      await on.typePin("owner-lock-your-pin", "1111");
      await remove();
      await on.is(`${SHEET}?.innerText.includes("That PIN is not right. Try again.")`, "a wrong PIN is refused");
      await on.typePin("owner-lock-your-pin", PIN);
      await remove();
      await on.is(`!${SHEET} && !document.querySelector("[data-lock-pin-open]")`, "removed");
    }
  });
});
