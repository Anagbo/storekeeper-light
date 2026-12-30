import assert from "node:assert/strict";
import { waitFor } from "./edgeApp.js";
import { GOOD_LAYOUT, layoutOf, sizeName } from "./roleWalk.js";
import { homeStands, picture, withViewerApp } from "./viewerShopsApp.js";

// 92 for the owner who may only look, in the real app: he looks at his Home, the owner removes him or blocks his phone,
// and at the next time the app asks the server the page comes. After a reload it is there again; Sign in leads to 74.
// Two files share it (viewerLostEdge, viewerLostWideEdge.test.js), so that they run side by side.

const AT = new Date(2026, 11, 30, 14, 20).getTime();
const LONG = "Nana Akosua Agyeiwaa Boatemaa Owusu-Ansah";
const removed = (removedByName) => ({ error: "removed_from_shop", removedByName, removedAt: AT });
const blocked = { error: "device_revoked", byName: "Kofi Asante", at: AT };

const PAGE = `(() => {
  const page = document.querySelector("[data-viewer-lost]");
  if (!page) return null;
  const box = page.getBoundingClientRect();
  return {
    covers: box.width >= innerWidth - 20 && box.height >= innerHeight - 1,
    title: page.querySelector("h1").textContent,
    line: page.querySelector("[data-viewer-lost-line]")?.textContent ?? "",
    help: page.querySelector("[data-viewer-lost-help]").textContent,
    buttons: [...page.querySelectorAll("button")].map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, height: r.height, width: r.width, inView: r.bottom <= innerHeight }; }),
    small: [...page.querySelectorAll("p, button")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 17).length,
    behind: Boolean(document.querySelector("[data-viewer-card]"))
  };
})()`;
const pageOf = async (app, where) => {
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-viewer-lost]") && !document.querySelector("[data-viewer-card]")`), `${where}: his page`, 20_000)
    .catch(async (error) => { throw new Error(`${error.message}; asked: ${await app.evaluate("JSON.stringify(window.__server.asked.slice(-6).map(({ call }) => call))")}; the page: ${await app.evaluate("document.body.innerText.slice(0, 300)")}`); });
  return app.evaluate(PAGE);
};
const copies = (app) => app.evaluate(`indexedDB.databases().then((all) => all.filter(({ name }) => /0193a8c0-000[1-6]/.test(name)).length)`);

export const lostAtSizes = (sizes) =>
  withViewerApp({ his: { items: 4 } }, async (app) => {
    for (const size of sizes) {
      const [width, height] = size;
      for (const [name, lost, line, help] of [
        ["removed", removed("Kofi Asante"), "Kofi Asante removed you on 30/12/2026, 14:20.", "If this is not right, talk to Kofi or to StoreKeeper support."],
        ["removed-long", removed(LONG), `${LONG} removed you on 30/12/2026, 14:20.`, "If this is not right, talk to Nana or to StoreKeeper support."],
        ["blocked", blocked, "Kofi Asante blocked this phone on 30/12/2026, 14:20.", "If this is not right, talk to Kofi or to StoreKeeper support."],
        ["blocked-no-name", { error: "device_revoked" }, "", "If this is not right, talk to StoreKeeper support."]
      ]) {
        const where = `${sizeName(size)} ${name}`;
        await app.open("his", width, height);
        await homeStands(app);
        assert.equal(await copies(app), 2, where);
        // The app goes to the back and comes to the front again.
        await app.evaluate(`window.__server.set({ lost: ${JSON.stringify(lost)} }), dispatchEvent(new Event("pagehide")), dispatchEvent(new Event("pageshow")), true`);
        const page = await pageOf(app, where);
        assert.deepEqual([page.covers, page.title, page.line, page.help, page.small], [true, "You can no longer see these shops", line, help, 0], where);
        assert.deepEqual(page.buttons.map(({ text }) => text), ["Contact support", "Sign in"], where);
        for (const button of page.buttons) {
          assert.ok(button.height >= 48 && button.inView, `${where}: ${button.text} is 48px or taller and in view`);
          if (width >= 768) assert.ok(button.width >= 160 && button.width <= 240, `${where}: ${button.text} ${button.width}px`);
        }
        assert.deepEqual(await layoutOf(app), GOOD_LAYOUT, where);
        await waitFor(async () => (await copies(app)) === 0, `${where}: the copies are gone`);
        await picture(app, `${name}-${sizeName(size)}`);
        if (width !== 340 && width !== 1280) continue;
        await app.reload();
        const again = await pageOf(app, `${where}, reloaded`);
        assert.deepEqual([again.title, again.line], [page.title, page.line], where);
        assert.equal(await copies(app), 0, where);
        await app.click("^Sign in$");
        await waitFor(() => app.evaluate(`!document.querySelector("[data-viewer-lost]") && /Forgot your PIN/.test(document.body.innerText)`), `${where}: Sign in`);
      }
    }
  }, { VITE_SUPPORT_WHATSAPP: "+39 06 1234 5678" });
