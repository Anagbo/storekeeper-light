// The eight looks of an exported Excel file, as data (docs/handoff/export-looks.md). A colour is six hex digits
// without the sign. The order is the one of the Excel look row in Settings. No imports, no words of the app's screens.

const pairs = (...list) => Object.freeze(list.map(([fill, ink]) => Object.freeze({ fill, ink })));
const pair = (fill, ink) => Object.freeze({ fill, ink });
const FLAG_RED = pair("FECACA", "991B1B");

// title: the title bar and the total row; shops: each shop in turn takes the next pair; weekend: the Day cell of a
// Saturday or Sunday; scale: Estimated profit, lowest to highest; flag: Profit counted on below 70%. words: how the
// Read me sheet names those colours.
const colours = (look) => Object.freeze({ ink: "1F2937", onFill: "FFFFFF", debtsPaid: "047857", spent: "B91C1C", flag: FLAG_RED, ...look, scale: Object.freeze(look.scale), words: Object.freeze({ debtsPaid: "green", spent: "red", flag: "red", ...look.words }) });

export const EXPORT_LOOKS = Object.freeze({
  green: colours({
    title: "03543F", subtitle: pair("ECFDF5", "065F46"), header: "059669",
    shops: pairs(["D1FAE5", "065F46"], ["DBEAFE", "1E40AF"], ["FEF3C7", "92400E"]),
    weekend: pair("E9D5FF", "6B21A8"),
    scale: ["FCA5A5", "FDE68A", "6EE7B7"],
    words: { weekend: "purple", low: "red", high: "green" }
  }),
  ocean: colours({
    title: "0C4A6E", subtitle: pair("F0F9FF", "075985"), header: "0284C7",
    shops: pairs(["BAE6FD", "075985"], ["C7D2FE", "3730A3"], ["A7F3D0", "047857"]),
    weekend: pair("FDE68A", "92400E"),
    scale: ["BAE6FD", "7DD3FC", "0284C7"],
    words: { weekend: "yellow", low: "light blue", high: "dark blue" }
  }),
  sunset: colours({
    title: "7C2D12", subtitle: pair("FFF7ED", "9A3412"), header: "EA580C",
    shops: pairs(["FED7AA", "9A3412"], ["FBCFE8", "9D174D"], ["FEF08A", "854D0E"]),
    weekend: pair("E9D5FF", "6B21A8"),
    scale: ["FEF3C7", "FDBA74", "F97316"],
    words: { weekend: "purple", low: "light yellow", high: "orange" }
  }),
  berry: colours({
    title: "4A044E", subtitle: pair("FDF4FF", "86198F"), header: "A21CAF",
    shops: pairs(["F5D0FE", "86198F"], ["DDD6FE", "5B21B6"], ["FECDD3", "9F1239"]),
    weekend: pair("FEF08A", "854D0E"),
    scale: ["FBCFE8", "E9D5FF", "A855F7"],
    words: { weekend: "yellow", low: "pink", high: "purple" }
  }),
  slate: colours({
    title: "1E293B", subtitle: pair("F8FAFC", "334155"), header: "475569",
    shops: pairs(["FFFFFF", "1E3A5F"], ["FFFFFF", "0F766E"], ["FFFFFF", "92400E"]),
    weekend: pair("E2E8F0", "334155"),
    scale: ["F8FAFC", "E2E8F0", "94A3B8"],
    words: { weekend: "light grey", low: "white", high: "grey" }
  }),
  sand: colours({
    title: "44403C", subtitle: pair("FAFAF9", "57534E"), header: "78716C",
    shops: pairs(["FFFFFF", "92400E"], ["FFFFFF", "3F6212"], ["FFFFFF", "1E3A5F"]),
    weekend: pair("E7E5E4", "44403C"),
    scale: ["FAFAF9", "E7E5E4", "A8A29E"],
    words: { weekend: "light grey", low: "white", high: "grey" }
  }),
  charcoal: colours({
    title: "111827", subtitle: pair("F3F4F6", "374151"), header: "1F2937",
    shops: pairs(["FFFFFF", "111827"], ["FFFFFF", "6B7280"], ["FFFFFF", "059669"]),
    weekend: pair("D1D5DB", "111827"),
    debtsPaid: "059669", spent: "374151",
    scale: ["F9FAFB", "A7F3D0", "10B981"],
    flag: pair("111827", "FFFFFF"),
    words: { weekend: "grey", low: "white", high: "green", spent: "dark grey", flag: "black" }
  }),
  // No colour at all, with a layout of its own (export-looks.md, section Plain). soft: the line under the title, the
  // notes and Currency; again: the date of the second and later rows of a day; hair and dayLine: the row lines.
  plain: Object.freeze({
    plain: true, ink: "262626", soft: "595959", again: "A6A6A6", grey: "F2F2F2", hair: "E7E7E7", dayLine: "7F7F7F", flag: pair("D9D9D9", "262626")
  })
});

export const PLAIN_LOOK = "plain";
