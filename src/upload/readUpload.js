import { DEFAULT_COUNTRY } from "../lib/countries.js";
import { checkRows } from "./checkRows.js";
import { FILE_CODES } from "./codes.js";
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
// kind, shopId, rows, fingerprint, source }. All of it is plain data and goes to saveUpload.js as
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
  // An unchanged example row stands in the list as left out; it is no row of the person, so it does not count for the
  // most rows of a file nor for the fingerprint.
  const filled = rows.map(({ row, cells }) => {
    const values = Object.fromEntries(fields.map((field) => [field, cells[places[field]] ?? ""]));
    return { row, values, cells, example: isExample(values), tooWide: isFilled(cells.slice(heading.length)) };
  });
  const own = filled.filter(({ example }) => !example);
  if (!filled.length) return refused({ code: FILE_CODES.noRows });
  if (own.length > maxRows) return refused({ code: FILE_CODES.tooManyRows, count: own.length, max: maxRows });

  return {
    ok: true,
    kind,
    shopId,
    rows: checkRows({ kind, rows: filled, items, separator, marks }),
    fingerprint: fingerprintRows(kind, own.map(({ values }) => plainRow(kind, values, separator, marks))),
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
