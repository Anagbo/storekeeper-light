// The one download button below 1024px (rules_global.phone_download) in real Edge.
import assert from "node:assert/strict";
import { waitFor } from "./edgeApp.js";

const DOWNLOAD = `(() => {
  const all = [...document.querySelectorAll("[data-download]")];
  if (!all.length || document.fonts.status !== "loaded") return null;
  const row = all[0].closest("[data-header-bar], [data-heading-row]");
  const heading = row?.querySelector("h1, h2");
  if (!heading) return { heading: null };
  all[0].scrollIntoView({ block: "center" });
  const words = document.createRange();
  words.selectNodeContents(heading);
  const box = ({ left, right, top, bottom, width, height }) => ({ left, right, top, bottom, width, height });
  const button = box(all[0].getBoundingClientRect());
  const text = box(words.getBoundingClientRect());
  return {
    count: all.length, name: all[0].getAttribute("aria-label"), words: all[0].textContent, heading: heading.textContent, button, text,
    onPage: document.querySelectorAll("[data-export]").length,
    inside: button.left >= 0 && button.right <= innerWidth,
    overlaps: text.right > button.left && text.left < button.right && text.bottom > button.top && text.top < button.bottom,
    sameRow: button.top < text.bottom && button.bottom > text.top,
    atRight: button.left >= text.right,
    reached: all[0].contains(document.elementFromPoint(button.left + button.width / 2, button.top + button.height / 2)),
    sideways: document.documentElement.scrollWidth > innerWidth
  };
})()`;

// No Excel and no CSV on the page, one 48px button on the row of its heading, at its right and not over its words.
export async function checkDownload(app, heading, at) {
  const { button, text, ...seen } = await waitFor(() => app.evaluate(DOWNLOAD), `${at}: the download button`);
  assert.deepEqual(seen, { count: 1, name: "Download", words: "", heading, onPage: 0, inside: true, overlaps: false, sameRow: true, atRight: true, reached: true, sideways: false }, `${at}: ${JSON.stringify({ button, text })}`);
  assert.deepEqual([button.width, button.height], [48, 48], at);
}

// Opens the sheet with Excel and CSV; it stays open while files are made. Nothing to do from 1024px up.
export async function openDownload(app) {
  await waitFor(() => app.evaluate(`(() => {
    if (document.querySelector("[data-export-buttons]")) return true;
    document.querySelector("[data-download]")?.click();
    return false;
  })()`), "Excel and CSV");
}
