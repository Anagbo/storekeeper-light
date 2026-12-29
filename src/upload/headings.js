import { FILE_CODES } from "./codes.js";
import { OTHER_TEMPLATE_HEADINGS, uploadColumns } from "./format.js";
import { oneLine } from "./names.js";

const headingKey = (text) => oneLine(text).toLowerCase();

const fieldsByHeading = (kind) => new Map(uploadColumns(kind).map(({ key, heading }) => [headingKey(heading), key]));

export function countKnownHeadings(kind, cells) {
  const fields = fieldsByHeading(kind);
  return cells.filter((cell) => fields.has(headingKey(cell))).length;
}

// Where each known column is: { places: { name: 0, ... } }, or { problem }. Other columns are ignored.
export function placeHeadings(kind, cells) {
  const columns = uploadColumns(kind);
  // First: a file from the other template often misses a column too, and that would send the owner to add it.
  const other = OTHER_TEMPLATE_HEADINGS[kind].find((heading) => cells.some((cell) => headingKey(cell) === headingKey(heading)));
  if (other) return { problem: { code: FILE_CODES.wrongKind, heading: other } };
  const fields = fieldsByHeading(kind);
  const places = {};
  for (const [index, cell] of cells.entries()) {
    const field = fields.get(headingKey(cell));
    if (!field) continue;
    if (field in places) {
      return { problem: { code: FILE_CODES.columnTwice, field, heading: columns.find(({ key }) => key === field).heading } };
    }
    places[field] = index;
  }
  const missing = columns.filter(({ key, needed }) => needed && !(key in places));
  if (missing.length) {
    return { problem: { code: FILE_CODES.columnMissing, fields: missing.map(({ key }) => key), headings: missing.map(({ heading }) => heading) } };
  }
  return { places };
}
