import { uploadColumns } from "./format.js";
import { plainRow } from "./plainRow.js";

// The example rows, with a dot for decimals. Both names are in the app's starter list
// (src/data/starter-items.json).
const EXAMPLES = Object.freeze({
  items: Object.freeze([
    Object.freeze({ name: "Rice 5 kg", price: "95.50", cost: "80.00", quantity: "10", unit: "bag", warning: "2" }),
    Object.freeze({ name: "Cooking oil 1 litre", price: "32.00", cost: "27.50", quantity: "24", unit: "bottle", warning: "6" })
  ]),
  stock: Object.freeze([
    Object.freeze({ name: "Rice 5 kg", quantity: "10", cost: "80.00", price: "95.50" }),
    Object.freeze({ name: "Cooking oil 1 litre", quantity: "24", cost: "27.50", price: "" })
  ])
});

const BOM = String.fromCharCode(0xfeff);

// The text of the file to download: the mark that tells Excel it is UTF-8, the headings, two example
// rows. No cell needs quotes. With semicolons the decimals get a comma, as Excel writes them there.
export function templateText(kind, separator = ",") {
  const columns = uploadColumns(kind);
  const written = (value) => (separator === ";" ? value.replace(".", ",") : value);
  const lines = [
    columns.map(({ heading }) => heading),
    ...EXAMPLES[kind].map((example) => columns.map(({ key }) => (key === "name" ? example.name : written(example[key]))))
  ];
  return `${BOM}${lines.map((cells) => `${cells.join(separator)}\r\n`).join("")}`;
}

// Whether a row of the file is an example that was left unchanged, also when Excel saved 95.50 as 95.5
// or a column was taken out. A file with names alone has no examples: the name could be a real item.
export function exampleRowCheck(kind, fields, separator, marks) {
  const keys = uploadColumns(kind).map(({ key }) => key).filter((key) => fields.includes(key));
  if (keys.length < 2) return () => false;
  const pick = (values) => Object.fromEntries(keys.map((key) => [key, values[key]]));
  const examples = new Set(EXAMPLES[kind].map((example) => JSON.stringify(plainRow(kind, pick(example), ",", marks))));
  return (values) => examples.has(JSON.stringify(plainRow(kind, values, separator, marks)));
}
