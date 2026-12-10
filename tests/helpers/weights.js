// Type weights in tests (approved 1 Dec 2026): a test names the ROLE it expects, never a class string.
// Unit renders check the role's token class (font-title, font-button, ...); real-browser tests compare the
// computed font-weight with the role's number (src/pos/theme.js TYPE_WEIGHTS, the same as src/styles.css).
import { TYPE_WEIGHTS } from "../../src/pos/theme.js";

export { TYPE_WEIGHTS };

const TOKEN = Object.freeze({
  title: "font-title", button: "font-button", name: "font-name", amount: "font-amount",
  amountBig: "font-amount-big", body: "font-body", input: "font-input"
});
const TOKENS = new Set(Object.values(TOKEN));

const classesOf = (value) => new Set(String(value?.props?.className ?? value ?? "").split(/\s+/).filter(Boolean));

// The role a className (or a rendered node) carries, or null; a node with two weight tokens is an error.
export function weightRole(value) {
  const found = [...classesOf(value)].filter((name) => TOKENS.has(name));
  if (found.length > 1) throw new Error(`two weight tokens: ${found.join(" ")}`);
  return found.length ? Object.keys(TOKEN).find((role) => TOKEN[role] === found[0]) : null;
}

// The number a role stands for (for computed font-weight in real Edge).
export const roleWeight = (role) => {
  if (!(role in TYPE_WEIGHTS)) throw new Error(`unknown weight role ${role}`);
  return TYPE_WEIGHTS[role];
};

// True when a className or node uses an old bare weight class (font-bold and the like).
export const BARE_WEIGHT = /(^|\s)(?:[a-z]+:)*font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)(\s|$)/;
export const hasBareWeight = (value) => BARE_WEIGHT.test(String(value?.props?.className ?? value ?? ""));
