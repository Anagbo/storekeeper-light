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

// CSV text in, checked rows out. `items` are the shop's item records, `country` the shop's country and
// `shopId` the shop they were read from. { ok: false, problem } refuses the whole file; else { ok: true,
// kind, shopId, rows, skipped, fingerprint, source }. All of it is plain data and goes to saveUpload.js as
// it is; `source` is the cells, for checkAgain and leftOut.js. Nothing is saved and nothing is a sentence: see codes.js.
// maxRows: only the measurement of a bigger file gives another one.
export function checkUploadText(text, { kind, items = [], country = DEFAULT_COUNTRY, shopId = null, maxRows = MAX_UPLOAD_ROWS }) {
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
    else filled.push({ row, values, cells, tooWide: isFilled(cells.slice(heading.length)) });
  }
  if (!filled.length) return refused({ code: FILE_CODES.noRows });
  if (filled.length > maxRows) return refused({ code: FILE_CODES.tooManyRows, count: filled.length, max: maxRows });

  return {
    ok: true,
    kind,
    shopId,
    rows: checkRows({ kind, rows: filled, items, separator, marks }),
    skipped,
    fingerprint: fingerprintRows(kind, filled.map(({ values }) => plainRow(kind, values, separator, marks))),
    source: { heading, rows: filled, separator, country }
  };
}

// The rows of a file that was read, checked against the items of another moment, in the same order. Without
// the search for nearly the same names (similar_name, closest): it decides nothing and takes most of the time.
export function checkAgain({ kind, source }, items) {
  return checkRows({ kind, rows: source.rows, items, separator: source.separator, marks: currencyMarks(source.country), findSimilar: false });
}

// The same from a File the person chose.
export async function readUpload(file, options) {
  const { text, problem } = await readUploadText(file);
  return problem ? refused(problem) : checkUploadText(text, options);
}
