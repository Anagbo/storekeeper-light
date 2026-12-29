import { DEFAULT_COUNTRY } from "../lib/countries.js";
import { checkRows } from "./checkRows.js";
import { FILE_CODES, SKIP_CODES } from "./codes.js";
import { isFilled, readCsv } from "./csv.js";
import { fingerprintRows } from "./fingerprint.js";
import { MAX_UPLOAD_ROWS } from "./format.js";
import { countKnownHeadings, placeHeadings } from "./headings.js";
import { currencyMarks } from "./numbers.js";
import { plainRow } from "./plainRow.js";
import { readUploadText } from "./readFile.js";
import { exampleRowCheck } from "./template.js";

const refused = (problem) => ({ ok: false, problem });

// CSV text in, checked rows out. `items` are the shop's item records, `country` the shop's country.
// { ok: false, problem } refuses the whole file; else { ok: true, kind, rows, skipped, fingerprint }.
// Nothing is saved and nothing is a sentence: see codes.js.
export function checkUploadText(text, { kind, items = [], country = DEFAULT_COUNTRY }) {
  const { separator, heading, rows, openQuoteRow } = readCsv(text, (cells) => countKnownHeadings(kind, cells));
  if (openQuoteRow !== null) return refused({ code: FILE_CODES.quoteOpen, row: openQuoteRow });
  const { places, problem } = placeHeadings(kind, heading);
  if (problem) return refused(problem);

  const marks = currencyMarks(country);
  const fields = Object.keys(places);
  const isExample = exampleRowCheck(kind, fields, separator, marks);
  const skipped = [];
  const filled = [];
  for (const { row, cells } of rows) {
    const values = Object.fromEntries(fields.map((field) => [field, cells[places[field]] ?? ""]));
    if (isExample(values)) skipped.push({ row, code: SKIP_CODES.example });
    else filled.push({ row, values, tooWide: isFilled(cells.slice(heading.length)) });
  }
  if (!filled.length) return refused({ code: FILE_CODES.noRows });
  if (filled.length > MAX_UPLOAD_ROWS) return refused({ code: FILE_CODES.tooManyRows, count: filled.length, max: MAX_UPLOAD_ROWS });

  return {
    ok: true,
    kind,
    rows: checkRows({ kind, rows: filled, items, separator, marks }),
    skipped,
    fingerprint: fingerprintRows(kind, filled.map(({ values }) => plainRow(kind, values, separator, marks)))
  };
}

// The same from a File the person chose.
export async function readUpload(file, options) {
  const { text, problem } = await readUploadText(file);
  return problem ? refused(problem) : checkUploadText(text, options);
}
