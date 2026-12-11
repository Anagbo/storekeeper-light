import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.sell_items_first 1 and 6 in real Edge: the Items | Amount switch is a radiogroup whose
// arrows move between Items and Amount with the focus on the selected segment, Space on the selected
// segment changes nothing, each segment is a 48px target, and the group fits (never wider than 480px).
const SEEDS = {
  items: `await setPreference("posSetupCompleted", true);
  await createProduct({ name: "Sugar", pricePesewas: 800 });`
};

const SWITCH = `(() => {
  const group = [...document.querySelectorAll('[role="radiogroup"]')].find((el) => el.getAttribute("aria-label") === "How are you selling?" && el.offsetParent);
  if (!group) return null;
  const radios = [...group.querySelectorAll('[role="radio"]')];
  const selected = radios.find((el) => el.getAttribute("aria-checked") === "true");
  const box = (el) => el.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    selected: selected?.getAttribute("aria-label"),
    focused: document.activeElement === selected,
    groupWidth: box(group).width, groupLeft: box(group).left, groupRight: box(group).right,
    heights: radios.map((el) => box(el).height),
    overflow: radios.some((el) => el.scrollWidth > el.clientWidth)
  };
})()`;

const FOCUS_SELECTED = `(() => { const el = document.querySelector('[role="radiogroup"] [role="radio"][aria-checked="true"]'); el.focus(); return document.activeElement === el; })()`;

async function press(app, key, code, keyCode, text) {
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, ...(text && { text }) });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
}

const settled = async (app, selected) => {
  try {
    return await waitFor(async () => {
      const s = await app.evaluate(SWITCH);
      return s?.selected === selected && s.focused && s;
    }, `${selected} selected and focused`, 5_000);
  } catch (error) {
    const s = await app.evaluate(SWITCH);
    const active = await app.evaluate(`document.activeElement?.outerHTML.slice(0, 120)`);
    throw new Error(`${error.message}: ${JSON.stringify(s)} active ${active}`);
  }
};

function checkLayout(s, at) {
  for (const height of s.heights) assert.ok(height >= 48, `${at}: segment is 48px (${height})`);
  assert.ok(s.groupWidth <= 480.5, `${at}: switch at most 480px (${s.groupWidth})`);
  assert.ok(s.groupLeft >= 0 && s.groupRight <= s.innerWidth, `${at}: switch inside the screen`);
  assert.equal(s.overflow, false, `${at}: segment text fits`);
  assert.ok(s.scrollWidth <= s.innerWidth, `${at}: no sideways scroll`);
}

test("Items | Amount switch in Edge at 340, 768, 1024 and 1280: arrows, Space, focus and size", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    for (const width of [340, 768, 1024, 1280]) {
      const at = `${width}px`;
      await app.open("items", width, 900);
      await app.click("^Sell$");
      const first = await waitFor(() => app.evaluate(SWITCH), `${at}: the switch on Items`);
      assert.equal(first.selected, "Sell with items", `${at}: opens on Items`);
      checkLayout(first, `${at} Items`);

      assert.equal(await app.evaluate(FOCUS_SELECTED), true);
      await press(app, "ArrowRight", "ArrowRight", 39);
      checkLayout(await settled(app, "Sell by amount"), `${at} Amount`);

      // Space on the selected segment keeps Amount (a radio is not unselected by Space).
      await press(app, " ", "Space", 32, " ");
      await sleep(300);
      assert.equal((await app.evaluate(SWITCH)).selected, "Sell by amount", `${at}: Space keeps Amount`);

      await press(app, "ArrowLeft", "ArrowLeft", 37);
      await settled(app, "Sell with items");
    }
  });
});
