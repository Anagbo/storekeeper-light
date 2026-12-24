// The export buttons of one screen on the real PosApp, for tests without a browser: the files a tap saves are kept in
// memory. The clock stands at Saturday 19 December 2026. Import "fake-indexeddb/auto" before this file.
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { readBook } from "./exportSample.js";
import { textOf, walk } from "./renderJsx.js";
import { freshShop, goTo, openAs } from "./roleApp.js";

export const NOW = new Date("2026-12-19T10:15:30").getTime();
export const DAYS = { kind: "custom", custom: { from: "2026-12-17", to: "2026-12-18" } };
export const at = (text) => new Date(text).getTime();
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;

export function fileControls(tree, wide) {
  const nodes = [...walk(tree)];
  const place = nodes.find((node) => (wide ? node.props?.["data-header-right"] !== undefined : node.type === "main"));
  // Back and the eye of My money are icons, no words.
  const names = [...walk(place)].filter((node) => node.type === "button").map(textOf).filter(Boolean);
  return wide ? names.slice(-2) : names.slice(0, 2);
}

export async function exportApp() {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const { m, shopId } = await freshShop();
  // The owner's account is on the phone before anything is recorded, so what is recorded is theirs (You).
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
  const files = [];
  let blob;
  let app = null;
  mock.method(URL, "createObjectURL", (made) => { blob = made; return "blob:test"; });
  mock.method(URL, "revokeObjectURL", () => {});
  globalThis.document = {
    visibilityState: "visible", addEventListener() {}, removeEventListener() {}, body: { appendChild() {} },
    createElement: () => ({ style: {}, remove() {}, click() { files.push({ name: this.download, blob }); } })
  };
  const close = () => {
    app?.unmount();
    app?.restoreConsole();
    app = null;
  };
  const button = (format) => [...walk(app.view.tree)].find((node) => node.type === "button" && node.props["data-export"] === format);
  return {
    m, shopId, files, button,
    async open(route, { without = [], width, role = "owner", choice = DAYS } = {}) {
      close();
      app = await openAs(m, shopId, role, { width });
      const capabilities = ALL.filter((name) => !without.includes(name));
      if (role === "owner") await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities, planCapabilities: capabilities, limits: {}, planId: "any" }, { replace: true });
      await goTo(app, route, { moneyChoice: choice });
    },
    text: () => app.text(),
    // The names of the two controls where the files are: the first ones after the header on the phone (sweep_30b point
    // 24, 24 Dec 2026), the ones beside the title on wide (rules_global.wide_v2 F, 23 Dec 2026).
    fileControls: (wide) => fileControls(app.view.tree, wide),
    async save(format) {
      await button(format).props.onClick();
      await app.settle();
      return files.at(-1);
    },
    async book() {
      return readBook(await (await this.save("xlsx")).blob.arrayBuffer());
    },
    async csv() {
      return (await (await this.save("csv")).blob.text()).replace("\uFEFF", "").trimEnd().split("\r\n");
    },
    // Every table of the shop, to see that nothing is written.
    everything: async () => Object.fromEntries(await Promise.all(m.db.tables.map(async (table) => [table.name, await table.toArray()]))),
    end() {
      close();
      delete globalThis.document;
      mock.restoreAll();
      mock.timers.reset();
    }
  };
}
