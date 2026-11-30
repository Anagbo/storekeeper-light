// Data model 1E: the one place for units. A product has a unit ("piece" unless set); every sale line
// stores the unit it was sold in next to its quantityMilli. Units that are weighed or measured allow
// fractions (2.5 kg); the others are counted in whole numbers on the screens.
export const DEFAULT_UNIT = "piece";

export const UNITS = Object.freeze(["piece", "kg", "litre", "pack", "bag", "dozen", "bottle", "other"]);

const FRACTION_UNITS = new Set(["kg", "litre"]);

export function isUnit(unit) {
  return UNITS.includes(unit);
}

// For later screens: whether the quantity pad may take a decimal point for this unit.
export function unitAllowsFraction(unit) {
  return FRACTION_UNITS.has(unit);
}

// A missing unit is a piece; anything else must be one of UNITS.
export function normalizeUnit(unit) {
  if (unit === undefined || unit === null) return DEFAULT_UNIT;
  if (!isUnit(unit)) throw new TypeError("Choose a valid unit for this item.");
  return unit;
}

// The word shown after a quantity. A piece shows no word ("2", never "2 pieces").
const UNIT_LABELS = {
  piece: ["", ""],
  kg: ["kg", "kg"],
  litre: ["litre", "litres"],
  pack: ["pack", "packs"],
  bag: ["bag", "bags"],
  dozen: ["dozen", "dozen"],
  bottle: ["bottle", "bottles"],
  // "other" has no word of its own, so it reads like a piece: "3".
  other: ["", ""]
};

export function unitLabel(unit, isOne) {
  const labels = UNIT_LABELS[unit] ?? UNIT_LABELS[DEFAULT_UNIT];
  return isOne ? labels[0] : labels[1];
}
