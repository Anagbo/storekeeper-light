import { displayName } from "../lib/displayName.js";
import { posText as t } from "./startTexts.js";

// The name a price level is shown with. The base level has none saved: it reads Retail.
export const priceLevelName = (level) => (level.name ? displayName(level.name) : level.isBase ? t("priceLevels.retail") : "");

// The levels to choose among, as { id, name }, the base level first. activeLevels: levelsActive(). While this phone
// holds no base level record the base is still one of them, with the id null (never a guessed one).
export function priceLevelChoices(activeLevels) {
  const choices = activeLevels.map((level) => ({ id: level.id, name: priceLevelName(level) }));
  if (!activeLevels.some((level) => level.isBase === true)) choices.unshift({ id: null, name: t("priceLevels.retail") });
  return choices;
}
