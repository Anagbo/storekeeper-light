import assert from "node:assert/strict";
import { sleep, waitFor } from "./edgeApp.js";
import { allTexts, readBook } from "./exportSample.js";
import { openWalk, sizeName } from "./roleWalk.js";
import { homeStands, withViewerApp } from "./viewerShopsApp.js";
import { still } from "./viewerPages.js";

// The owner who may only look, without and with the switch Sees profit and costs (view-owner-2 ITEM 5): every page he has
// and every file he can save. Without it the costs are in the records all the same (costsSent): a server that sends them
// must not matter. Two files share it (viewerProfit*Edge.test.js).

const START = { shops: 2, cost: 317, costsSent: true };
const CASES = { without: { ...START, profit: false }, with: { ...START, profit: true } };

// The words of a profit, a cost and the value of stock; 3.17 is what one cost, 987,654.00 the cost of the biggest sale and
// 246,913.00 its profit.
const TELLS = /profit|\bcosts?\b|paid for one|on your shelf|3\.17\b|987,?654|246,?913/i;

// Everything on the page, with the names only a screen reader has, and any sheet over it.
const TEXT = `[document.body.innerText, ...[...document.querySelectorAll("[aria-label]")].map((el) => el.getAttribute("aria-label"))].join("\\n")`;

const tap = (app, words) => waitFor(() => app.evaluate(`(() => {
  const el = [...document.querySelectorAll("main button, main a[href], main tr, [role=dialog] button")].find((node) => node.offsetParent && !node.disabled && new RegExp(${JSON.stringify(words)}).test(node.getAttribute("aria-label") || node.textContent));
  if (!el) return false;
  (el.matches("tr") ? el.querySelector("button") ?? el : el).click();
  return true;
})()`), `something to tap: ${words}`);

const CATCH_FILES = `(() => {
  window.__files = [];
  const made = URL.createObjectURL.bind(URL);
  const blobs = new Map();
  URL.createObjectURL = (blob) => { const url = made(blob); blobs.set(url, blob); return url; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push({ name: this.download, blob: blobs.get(this.href) }); else click.call(this); };
  return true;
})()`;

// The words of the file that a tap on Excel or CSV saves.
async function savedFile(app, format) {
  const before = await app.evaluate("window.__files.length");
  await waitFor(() => app.evaluate(`(() => { const el = [...document.querySelectorAll('[data-export="${format}"]')].find((node) => node.offsetParent && !node.disabled); if (!el) return false; el.click(); return true; })()`), `the ${format} button`);
  await waitFor(() => app.evaluate(`window.__files.length > ${before}`), `the ${format} file`, 30_000);
  const { name, data } = await app.evaluate(`(async () => {
    const { name, blob } = window.__files.at(-1);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return { name, data: btoa(text) };
  })()`);
  const bytes = Buffer.from(data, "base64");
  if (format === "csv") return [name, bytes.toString("utf8")];
  const book = await readBook(bytes);
  const numbers = book.worksheets.flatMap((sheet) => sheet.getSheetValues().flat().filter((value) => typeof value === "number").map((value) => value.toFixed(2)));
  return [name, [...book.worksheets.map((sheet) => sheet.name), ...allTexts(book), ...numbers].join("\n")];
}

// Every page and every file, one after the other: [name, its words].
async function everything(app, size) {
  const wide = size[0] >= 768;
  const found = [];
  const read = async (name) => { await still(app); found.push([name, await app.evaluate(TEXT)]); };
  const files = async (name) => {
    for (const format of ["xlsx", "csv"]) {
      if (!wide) await waitFor(() => app.evaluate(`(() => { if (document.querySelector("[data-download-sheet]")) return true; document.querySelector("main [data-download]")?.click(); return false; })()`), "the download sheet");
      if (!wide) found.push([`${name}, Download`, await app.evaluate(TEXT)]);
      const [file, words] = await savedFile(app, format);
      found.push([`${name}, ${file}`, words]);
    }
    if (!wide) await waitFor(() => app.evaluate(`(() => { const sheet = document.querySelector("[data-download-sheet]"); if (!sheet) return true; sheet.click(); return false; })()`), "the download sheet closed");
  };
  const side = (route) => app.evaluate(`document.querySelector('[data-side-row="${route}"]').click()`);
  const menu = async (row) => { await app.openMenu(); await app.click(row); };

  await read("Home");
  await app.tab("Items");
  await read("Items");
  await app.tab("Owed");
  await read("Owed");
  if (!wide) await app.click("^Open Nana");
  await read("A debtor");
  await app.tab("Money");
  await read("My money, one shop"); // Its files are on What sells; My money has them with All shops.
  for (const period of ["This week", "This month"]) {
    await tap(app, `^${period}$`);
    await read(`My money, ${period}`);
  }
  await app.evaluate(`document.querySelector("main [data-shop-dropdown]").click()`);
  await waitFor(() => app.evaluate(`(() => { const option = [...document.querySelectorAll("[data-shop-option]")].find((el) => el.textContent.trim() === "All shops"); option?.click(); return Boolean(option); })()`), "All shops");
  await read("My money, All shops");
  await files("My money, All shops");
  const details = async () => { if (wide) await side("MoreDetails"); else await menu("^More details"); };
  for (const report of ["What sells", "Customers and sellers", "Stock"]) {
    await details();
    await read("More details");
    await tap(app, `^${report}`);
    await read(report);
    await files(report);
  }
  await tap(app, "Item 01");
  await read("The deliveries of an item");
  if (wide) await side("TodaysTransactions"); else await menu("^Today’s transactions");
  await read("Today’s transactions");
  await tap(app, "1,234,567\\.00");
  await sleep(300);
  await read("A sale");
  return found;
}

export async function profitWalk(size) {
  await withViewerApp(CASES, async (app) => {
    const pagesOf = async (name) => {
      await openWalk(app, name, size);
      await homeStands(app);
      await app.evaluate(CATCH_FILES);
      return everything(app, size);
    };
    const without = await pagesOf("without");
    const telling = without.filter(([, words]) => TELLS.test(words)).map(([name, words]) => `${name}: ${words.split("\n").filter((line) => TELLS.test(line)).slice(0, 4).join(" | ")}`);
    assert.deepEqual(telling, [], `${sizeName(size)}: nothing tells a profit, a cost or the value of stock`);
    assert.deepEqual(without.filter(([, words]) => /undefined|NaN|\bnull\b/.test(words)).map(([name]) => name), [], "no hole where it was left out");

    // The same walk with the switch: these do tell it, so the walk looks in the right places.
    const told = new Set((await pagesOf("with")).filter(([, words]) => TELLS.test(words)).map(([name]) => name.replace(/ \d{4}-.*(\.\w+)$/, "$1")));
    for (const name of ["Home", "My money, one shop", "My money, All shops", "Stock", "The deliveries of an item"]) assert.ok(told.has(name), `${name} tells it with the switch; found: ${[...told].join("; ")}`);
    for (const page of ["My money, All shops", "What sells", "Stock"]) for (const type of ["xlsx", "csv"]) assert.ok([...told].some((name) => name.startsWith(`${page}, `) && name.endsWith(`.${type}`)), `${page}, the ${type} file`);
  });
}
