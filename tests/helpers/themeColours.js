import { readFileSync } from "node:fs";

// The colour variables of src/styles.css, for the tests that name a colour by its ROLE (bg-primary,
// text-status-money-in) and not by a raw shade.
const css = readFileSync(new URL("../../src/styles.css", import.meta.url), "utf8");

// { "--color-primary": "oklch(…)", … } as written in the @theme blocks.
export const THEME_COLOURS = Object.fromEntries([...css.matchAll(/^\s*(--color-[a-z0-9-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value.trim()]));

const classesOf = (node) => String(typeof node === "string" ? node : node?.props?.className ?? "").split(/\s+/);

// Whether an element (or a class string) has the class: hasRole(button, "bg-primary"). Whole classes only, so
// bg-primary is not found in bg-primary-alt. The role must be a real variable, so a misspelt one throws.
export function hasRole(node, cls) {
  const name = `--color-${cls.replace(/!$/, "").replace(/^(?:[a-z-]+:)*(?:bg|text|border|ring|outline|fill)-/, "")}`;
  if (!(name in THEME_COLOURS)) throw new Error(`${cls}: no ${name} in src/styles.css`);
  return classesOf(node).includes(cls);
}
