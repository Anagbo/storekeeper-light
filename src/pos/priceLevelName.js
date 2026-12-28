import { displayName } from "../lib/displayName.js";
import { posText as t } from "./i18n.js";

// The name a price level is shown with. The base level has none saved: it reads Retail.
export const priceLevelName = (level) => (level.name ? displayName(level.name) : level.isBase ? t("priceLevels.retail") : "");
