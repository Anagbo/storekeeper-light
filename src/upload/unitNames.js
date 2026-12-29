// How people write the 8 units (src/lib/units.js) in a file. Capitals, spaces and dots do not matter.
const WRITTEN = Object.freeze({
  piece: ["piece", "pieces", "pc", "pcs", "pce", "pces"],
  kg: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "kilogramme", "kilogrammes"],
  litre: ["litre", "litres", "liter", "liters", "l", "lt", "lts", "ltr", "ltrs"],
  pack: ["pack", "packs", "packet", "packets", "pk", "pks", "pkt", "pkts"],
  bag: ["bag", "bags"],
  dozen: ["dozen", "dozens", "doz", "dz"],
  bottle: ["bottle", "bottles", "btl", "btls"],
  other: ["other", "others"]
});

const UNIT_BY_WORD = new Map(Object.entries(WRITTEN).flatMap(([unit, words]) => words.map((word) => [word, unit])));

// The unit code, null for an empty cell, undefined for a word that is not in the list (never a guess).
export function readUnit(cell) {
  const word = String(cell ?? "").toLowerCase().replace(/[\s.]/g, "");
  return word ? UNIT_BY_WORD.get(word) : null;
}
