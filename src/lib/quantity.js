import { DEFAULT_UNIT, unitAllowsFraction, unitLabel } from "./units.js";

// Data model 1E: a quantity is an integer of thousandths, quantityMilli (1000 = 1 unit), never a
// float. The screens still count in whole numbers; they step by one unit (QUANTITY_SCALE).
export const QUANTITY_SCALE = 1000;

export function isQuantityMilli(quantityMilli) {
  return Number.isSafeInteger(quantityMilli) && quantityMilli > 0;
}

// A whole count from a screen (1, 2, 3) as quantityMilli.
export function quantityMilliFromCount(count) {
  if (!Number.isSafeInteger(count) || count <= 0) throw new TypeError("Item quantities must be positive whole numbers.");
  const quantityMilli = count * QUANTITY_SCALE;
  if (!Number.isSafeInteger(quantityMilli)) throw new RangeError("The item quantity is too large.");
  return quantityMilli;
}

// The whole count a stepper or the 38 pad shows: 2000 is 2. A fraction is cut down (screens only
// show whole numbers until the measured-item screens exist).
export function countFromQuantityMilli(quantityMilli) {
  return Math.trunc(quantityMilli / QUANTITY_SCALE);
}

// The one line-total rule: round half up of unitPricePesewas x quantityMilli / 1000, in integer
// math only (BigInt, so a large price times a large quantity is never rounded by a float).
// 333 x 1500 = 499.5 is 500; 400 x 2500 (2.5 kg) is 1000. Profit uses the same rule on the cost.
export function lineTotalPesewas(unitPricePesewas, quantityMilli) {
  if (!Number.isSafeInteger(unitPricePesewas) || unitPricePesewas < 0) throw new TypeError("Item prices must be whole pesewas.");
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0) throw new TypeError("Item quantities must be whole thousandths.");
  const scale = BigInt(QUANTITY_SCALE);
  const total = (BigInt(unitPricePesewas) * BigInt(quantityMilli) + scale / 2n) / scale;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("The item total is too large.");
  return Number(total);
}

// A line whose total rounds to nothing cannot be sold ("This amount is too small to sell.").
export function isTooSmallToSell(line) {
  return lineTotalPesewas(line.unitPricePesewas, line.quantityMilli) === 0;
}

// The quantity as people read it: 2000 is "2", 2500 kg is "2.5 kg", 1000 bag is "1 bag". A piece
// shows the number only, so a whole-number sale reads as it always did.
export function formatQuantity(quantityMilli, unit = DEFAULT_UNIT) {
  if (!Number.isSafeInteger(quantityMilli)) return "";
  // The sign is written once, in front: Math.trunc(-0.5) is -0, which prints as "0".
  const sign = quantityMilli < 0 ? "-" : "";
  const whole = Math.trunc(Math.abs(quantityMilli) / QUANTITY_SCALE);
  const fraction = Math.abs(quantityMilli) % QUANTITY_SCALE;
  const number = sign + (fraction
    ? `${whole}.${String(fraction).padStart(3, "0").replace(/0+$/, "")}`
    : String(whole));
  const label = unitLabel(unit, quantityMilli === QUANTITY_SCALE);
  return label ? `${number} ${label}` : number;
}

// A typed quantity as quantityMilli, from its digits only (never a float): "" is null, "3" is 3000,
// "2.5" is 2500 for kg and litre. NaN when it is not a quantity of that unit (a fraction of a piece).
export function parseQuantityMilli(text, unit = DEFAULT_UNIT) {
  const clean = String(text ?? "").trim();
  if (!clean) return null;
  const match = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(clean);
  if (!match || (match[2] !== undefined && !unitAllowsFraction(unit))) return NaN;
  return Number(match[1]) * QUANTITY_SCALE + Number((match[2] ?? "").padEnd(3, "0"));
}

// What a quantity field keeps of what was typed: digits, and one point for kg and litre (so a stray
// letter never shows). Text left from another unit is kept and parseQuantityMilli says if it is wrong.
export function cleanQuantityText(text, unit = DEFAULT_UNIT) {
  const digits = String(text ?? "").replace(/,/g, ".").replace(unitAllowsFraction(unit) ? /[^\d.]/g : /[^\d]/g, "");
  const [whole, ...rest] = digits.split(".");
  return rest.length ? `${whole || "0"}.${rest.join("").slice(0, 3)}` : whole;
}

// The text of a saved quantity in a field ("2.5"); "" when there is none or it is below zero.
export function quantityText(quantityMilli) {
  return Number.isSafeInteger(quantityMilli) && quantityMilli >= 0 ? formatQuantity(quantityMilli) : "";
}

// An item in a reason or a note: "Rice × 2"; one piece is the name alone ("Rice"); a measured or
// packed unit always says how much ("Rice × 1 bag", "Rice × 2.5 kg").
export function nameWithQuantity(name, quantityMilli, unit = DEFAULT_UNIT) {
  const cleanName = String(name ?? "").trim();
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli <= 0) return cleanName;
  if (quantityMilli === QUANTITY_SCALE && (unit ?? DEFAULT_UNIT) === DEFAULT_UNIT) return cleanName;
  return `${cleanName} × ${formatQuantity(quantityMilli, unit ?? DEFAULT_UNIT)}`;
}
