// The two ways a file is drawn (docs/handoff/export-looks.md): the colour looks, and Plain. A sheet asks for a part by
// its name and gets { font, fill, border }. A style is an object that cells share: it is never changed once a cell has it.

const argb = (hex) => ({ argb: `FF${hex}` });
const solid = (hex) => ({ type: "pattern", pattern: "solid", fgColor: argb(hex) });
const line = (style, hex) => ({ style, color: argb(hex) });
const arial = (size, hex, more) => ({ name: "Arial", size, color: argb(hex), ...more });

function colouredStyles(look) {
  const shopOf = (index) => look.shops[index % look.shops.length];
  const bar = (size) => ({ font: arial(size, look.onFill, { bold: true }), fill: solid(look.title), alignment: { vertical: "middle", indent: 1 } });
  const heading = { font: arial(11, look.onFill, { bold: true }), fill: solid(look.header) };
  const total = { font: arial(12, look.onFill, { bold: true }), fill: solid(look.title) };
  return {
    headerHeight: 30, rowHeight: 21, totalHeight: 28, bars: true,
    // Rows left empty between the table and its total, and between the total and the note.
    totalGap: 1, noteGap: 0, readMeWidth: 95,
    byShop: { title: "Each shop and all shops together", subtitle: null, headerRow: 3, share: false, rowHeight: 26, totalHeight: 30 },
    title: { style: bar(20), height: 40 },
    sheetTitle: { style: bar(18), height: 36 },
    subtitle: { style: { font: arial(11, look.subtitle.ink, { italic: true }), fill: solid(look.subtitle.fill), alignment: { vertical: "middle", indent: 1 } }, height: 22 },
    heading,
    body({ key }, { shop, weekend = false }) {
      const day = key === "day" && weekend;
      const ink = { shop: shopOf(shop).ink, debtsPaid: look.debtsPaid, spent: look.spent }[key] ?? (day ? look.weekend.ink : look.ink);
      return {
        font: arial(11, ink, day || ["shop", "sales", "debtsPaid"].includes(key) ? { bold: true } : {}),
        fill: solid(day ? look.weekend.fill : shopOf(shop).fill),
        border: { bottom: line("thin", "FFFFFF") }
      };
    },
    total,
    note: { font: arial(10, look.subtitle.ink, { italic: true }) },
    readMe(index) {
      const fill = solid(index % 2 ? "FFFFFF" : look.subtitle.fill);
      return [{ font: arial(11, look.subtitle.ink, { bold: true }), fill }, { font: arial(11, look.ink), fill }];
    }
  };
}

function plainStyles(look) {
  const title = { style: { font: arial(14, look.ink, { bold: true }) } };
  const bold = arial(10, look.ink, { bold: true });
  const readMeLine = { bottom: line("thin", look.hair) };
  return {
    headerHeight: 26, bars: false, totalGap: 0, noteGap: 1, readMeWidth: 90,
    byShop: { title: "By shop", subtitle: "Formulas read the first sheet: change a number there and this page updates.", headerRow: 4, share: true },
    title,
    sheetTitle: title,
    subtitle: { style: { font: arial(10, look.soft) } },
    heading: { font: bold, fill: solid(look.grey), border: { bottom: line("medium", look.ink) } },
    body({ key }, { again = false, endOfDay = false }) {
      return {
        font: key === "currency" ? arial(9, look.soft)
          : arial(10, ["date", "day"].includes(key) && again ? look.again : look.ink, ["shop", "sales", "profit"].includes(key) ? { bold: true } : {}),
        border: { bottom: line("thin", endOfDay ? look.dayLine : look.hair) }
      };
    },
    total: { font: bold, fill: solid(look.grey), border: { top: line("thin", look.ink), bottom: line("double", look.ink) } },
    note: { font: arial(9, look.soft, { italic: true }) },
    readMe: () => [{ font: bold, border: readMeLine }, { font: arial(10, look.ink), border: readMeLine }]
  };
}

export const stylesOf = (look) => (look.plain ? plainStyles(look) : colouredStyles(look));

// Estimated profit on its colour scale (not in Plain).
export const scaleRule = (look) => ({ type: "colorScale", priority: 1, cfvo: [{ type: "min" }, { type: "percentile", value: 50 }, { type: "max" }], color: look.scale.map(argb) });

// The one flag. formula: which cells have it.
export const flagRule = (look, formula) => ({
  type: "expression",
  priority: 2,
  formulae: [formula],
  style: { fill: { type: "pattern", pattern: "solid", bgColor: argb(look.flag.fill) }, font: { color: argb(look.flag.ink), bold: true } }
});
