import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { sleep, waitFor } from "./edgeApp.js";
import { has, sees } from "./edgeReturns.js";
import { atEverySize, LAYOUT } from "./uploadSizes.js";

// One screen at every size in real Edge. folder: where a picture of each is kept ("": none).
export function screensAtEverySize(folder) {
  const taken = [];
  if (folder) mkdirSync(folder, { recursive: true });

  // Nothing runs over and no word is cut, at every size; the picture of it. open: what brings the part (selector) back
  // when a size does not show it.
  async function everySize(app, screen, selector, { open = null } = {}) {
    await atEverySize(app, async (size) => {
      const where = `${screen} ${size}`;
      if (open && !(await has(app, selector))) await open();
      await sees(app, selector);
      const layout = await app.evaluate(LAYOUT);
      assert.ok(layout.pageWide <= layout.innerWidth && layout.areaOver <= 0, `${where}: runs over`);
      assert.deepEqual(layout.cut, [], `${where}: words that are cut`);
      // What it is about is wholly in view once it is scrolled to.
      const part = await app.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth }; })()`);
      assert.ok(part.left >= 0 && part.right <= part.width + 0.5, `${where}: ${JSON.stringify(part)}`);
      if (!folder) return;
      await sleep(200);
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${folder}/${screen}-${size}.png`, Buffer.from(data, "base64"));
      taken.push([screen, size, data]);
    });
    await app.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 915, deviceScaleFactor: 2, mobile: true });
    await waitFor(() => app.evaluate(`document.querySelector(".pos-app").dataset.layout === "phone"`), "the phone again");
  }

  // The sizes of each screen on two sheets, drawn by the same browser: the phones and tablets, and the laptops.
  async function sheets(app) {
    if (!folder) return;
    await app.send("Page.navigate", { url: "about:blank" });
    await sleep(200);
    for (const screen of new Set(taken.map(([name]) => name))) {
      for (const [part, width, height] of [["small", 2300, 940], ["wide", 2400, 1560]]) {
        await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await app.evaluate(`(document.body.innerHTML = "", document.body.style.cssText = "margin:0;display:flex;flex-wrap:wrap;gap:12px;background:#777;font:16px sans-serif;color:#fff", true)`);
        for (const [, size, data] of taken.filter(([name, size]) => name === screen && /^1[24]/.test(size) === (part === "wide"))) {
          await app.evaluate(`new Promise((resolve) => { const box = document.createElement("div"); box.textContent = ${JSON.stringify(size)}; const image = new Image(); image.style.cssText = "display:block;height:${part === "wide" ? 735 : 910}px"; image.onload = () => resolve(true); image.src = "data:image/png;base64,${data}"; box.append(image); document.body.append(box); })`);
        }
        const { data } = await app.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${folder}/sheet-${screen}-${part}.png`, Buffer.from(data, "base64"));
      }
    }
    taken.length = 0;
  }

  return { everySize, sheets };
}
