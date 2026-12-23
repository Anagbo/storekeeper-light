// rules_global.helper_size (20 Dec 2026): all text is 17px or larger, but the grey helper lines, which are the one
// 13px token text-helper (rules_global.wide_v2 HELPER LINE SIZE, 23 Dec 2026; checked in textSizeScan.test.js and
// helperLines.test.js). These are the ONLY other sizes below 17px that tests/textSizeScan.test.js lets through: file
// under src, the size as written, how many times, and why.
export const ALLOW = [
  { file: "pos/PosComponents.jsx", size: "text-[12px]", count: 2, reason: "bottom tab labels (decided in step 30b)" },
  { file: "pos/ColumnChart.jsx", size: "text-[15px]", count: 1, reason: "chart axis labels under the columns (days and dates)" },
  { file: "pos/PosComponents.jsx", size: "text-[9px]", count: 1, reason: "not text: the aria-hidden + between the small payment icons" },
  { file: "pos/PosComponents.jsx", size: "text-xs", count: 1, reason: "not text: the aria-hidden + between the medium payment icons" },
  { file: "pos/PosComponents.jsx", size: "text-base", count: 1, reason: "not text: the aria-hidden + between the large payment icons" }
];
