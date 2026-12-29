// CSV text as rows of cells, with quotes as Excel writes them: a cell in quotes may hold the separator,
// line breaks and "" for one quote; a quote inside a cell without quotes is just a character (2" pipe).

const SEPARATORS = Object.freeze([",", ";", "\t"]);

// Excel obeys a first line "sep=;" and does not show it, so it is no row.
const SEPARATOR_LINE = /^\s*"?sep=([,;\t])"?[,;\t ]*(?:\r\n|\r|\n|$)/i;

const isLineEnd = (char) => char === "\n" || char === "\r";

export const isFilled = (cells) => cells.some((cell) => cell.trim() !== "");

// A heading row: something other than separators, whichever separator is being tried.
const isHeadingRow = (cells) => cells.some((cell) => /[^\s,;"]/.test(cell));

// { rows, openQuoteRow }: openQuoteRow is the row (from 1) of a quote that never closes, else null. A line
// break inside quotes does not start a row, as in Excel. `stop(cells)` true ends the reading there.
export function parseCells(text, separator, stop = () => false) {
  const rows = [];
  let cells = [];
  let at = 0;
  while (at < text.length) {
    let cell = "";
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote === -1) return { rows, openQuoteRow: rows.length + 1 };
        cell += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        cell += '"';
        at += 1;
      }
    }
    const start = at;
    while (at < text.length && text[at] !== separator && !isLineEnd(text[at])) at += 1;
    cells.push(cell + text.slice(start, at));
    if (text[at] === separator) {
      at += 1;
      if (at < text.length) continue;
      cells.push("");
    } else if (text[at] === "\r" && text[at + 1] === "\n") at += 2;
    else at += 1;
    rows.push(cells);
    if (stop(cells)) return { rows, openQuoteRow: null };
    cells = [];
  }
  return { rows, openQuoteRow: null };
}

// The separator is the one that finds the most known headings in the heading row, then the one that makes
// the most cells; a single heading alone is a comma file. `countKnown(cells)` says how many are known.
function findSeparator(text, countKnown) {
  let best = { separator: SEPARATORS[0], known: -1, cells: 0 };
  for (const separator of SEPARATORS) {
    const cells = parseCells(text, separator, isHeadingRow).rows.at(-1) ?? [];
    const known = countKnown(cells);
    if (known > best.known || (known === best.known && cells.length > best.cells)) best = { separator, known, cells: cells.length };
  }
  return best.separator;
}

// { separator, heading, rows: [{ row, cells }], openQuoteRow }: only filled rows, numbered as Excel shows
// them (blank rows count). The heading is the first row with something in it.
export function readCsv(text, countKnown) {
  const line = SEPARATOR_LINE.exec(text);
  const body = line ? text.slice(line[0].length) : text;
  const separator = line ? line[1] : findSeparator(body, countKnown);
  const { rows, openQuoteRow } = parseCells(body, separator);
  const headingAt = rows.findIndex(isHeadingRow);
  if (openQuoteRow !== null || headingAt === -1) return { separator, heading: [], rows: [], openQuoteRow };
  const filled = [];
  for (let index = headingAt + 1; index < rows.length; index += 1) {
    if (isFilled(rows[index])) filled.push({ row: index + 1, cells: rows[index] });
  }
  return { separator, heading: rows[headingAt], rows: filled, openQuoteRow };
}
