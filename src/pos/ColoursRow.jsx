import { PALETTES } from "../theme/palettes.js";
import { posText as t } from "./i18n.js";
import { LookRow } from "./LookRow.jsx";
import { useShopPaletteKey } from "./ShopPalette.jsx";

const OPTIONS = Object.entries(PALETTES).map(([key, { primary, accent, light }]) => ({
  value: key, label: t(`palette.${key}`), swatch: [primary.primary, accent.accent, light.light]
}));

// The shop's palette on 47. The entry shown is the palette that is drawn, without the ?palette= preview.
export default function ColoursRow(props) {
  const shown = useShopPaletteKey();
  return <LookRow kind="palette" capability="choose_palette" id="colours" name="palette" label={t("settings.colours")} hint={t("settings.coloursHint")} options={OPTIONS} shown={shown} {...props} />;
}
