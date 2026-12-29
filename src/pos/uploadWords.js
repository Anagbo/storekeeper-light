import { formatGhs } from "../lib/money.js";
import { formatQuantity } from "../lib/quantity.js";
import { FILE_CODES, MARK_CODES, NOTE_CODES, OUTCOMES, PROBLEM_CODES, SAVE_CODES, SAVE_NOTE_CODES } from "../upload/codes.js";
import { posText as t } from "./i18n.js";

// The words of every code of the upload (src/upload/codes.js), in one table a kind: code → what it says, given the
// problem, the note or the mark as the reader or the save gave it. null: nothing is shown for it.
// tests/uploadScreenRows.test.js: no code is without an entry here.

const notCsv = () => t("upload.notCsv");
const notSaved = () => t("upload.saveFailed");
const unclear = ({ field }) => t(`upload.unclear.${field}`);

export const FILE_WORDS = Object.freeze({
  [FILE_CODES.notCsv]: () => t("upload.notCsvName"),
  [FILE_CODES.tooBig]: () => t("upload.tooBig"),
  [FILE_CODES.empty]: () => t("upload.emptyFile"),
  [FILE_CODES.unreadable]: () => t("upload.unreadable"),
  [FILE_CODES.wrongKind]: (_, kind) => t(kind === "stock" ? "upload.isItemsFile" : "upload.isStockFile"),
  [FILE_CODES.excel]: notCsv,
  [FILE_CODES.pdf]: notCsv,
  [FILE_CODES.notText]: notCsv,
  [FILE_CODES.utf16]: notCsv,
  [FILE_CODES.quoteOpen]: notCsv,
  [FILE_CODES.columnMissing]: ({ headings }) => t("upload.columnMissing", { name: headings[0] }),
  [FILE_CODES.columnTwice]: ({ heading }) => t("upload.columnTwice", { name: heading }),
  [FILE_CODES.tooManyRows]: ({ max }) => t("upload.tooManyRows", { n: max }),
  [FILE_CODES.noRows]: () => t("upload.noRows")
});

export const PROBLEM_WORDS = Object.freeze({
  [PROBLEM_CODES.exampleRow]: () => t("upload.exampleRow"),
  [PROBLEM_CODES.nameMissing]: () => t("upload.noName"),
  [PROBLEM_CODES.nameTooLong]: () => t("upload.nameTooLong"),
  [PROBLEM_CODES.nameChangedByExcel]: () => t("upload.nameByExcel"),
  [PROBLEM_CODES.nameTwice]: () => t("upload.nameTwice"),
  [PROBLEM_CODES.rowTooWide]: () => t("upload.rowTooWide"),
  [PROBLEM_CODES.unclear]: unclear,
  [PROBLEM_CODES.tooManyDecimals]: unclear,
  [PROBLEM_CODES.negative]: unclear,
  [PROBLEM_CODES.tooHigh]: unclear,
  // The approved words name the quantity, so a warning with decimals is said as a warning.
  [PROBLEM_CODES.noDecimals]: (problem) => (problem.field === "warning" ? unclear(problem) : t("upload.wholeQuantity")),
  [PROBLEM_CODES.priceZero]: () => t("upload.priceZero"),
  [PROBLEM_CODES.quantityMissing]: () => t("upload.noQuantity"),
  [PROBLEM_CODES.quantityZero]: () => t("upload.noQuantity"),
  [PROBLEM_CODES.unitUnknown]: () => t("upload.unitUnknown")
});

// Why a row without a problem in its cells is left out; the other outcomes are the tags of uploadRows.js.
export const OUTCOME_WORDS = Object.freeze({
  [OUTCOMES.new]: null,
  [OUTCOMES.same]: null,
  [OUTCOMES.changed]: null,
  [OUTCOMES.arrived]: null,
  [OUTCOMES.fitsTwo]: () => t("upload.nameFitsTwo"),
  [OUTCOMES.notFound]: ({ closest }) => (closest ? t("upload.didYouMean", { item: closest.name }) : t("upload.notFound")),
  [OUTCOMES.notCounted]: () => t("upload.notCounted")
});

export const NOTE_WORDS = Object.freeze({
  [NOTE_CODES.quantityNotUsed]: () => t("upload.quantityNotUsed"),
  // An item the shop has and does not count, or a new one without a quantity.
  [NOTE_CODES.warningNotUsed]: (_, { itemId }) => t(itemId ? "upload.notCounted" : "upload.warningNeedsQuantity"),
  [NOTE_CODES.unitNotUsed]: null
});

const NOTHING_BEFORE = "–";
const amount = (pesewas) => (pesewas === null ? NOTHING_BEFORE : formatGhs(pesewas));

// { field, from, to } of a row's changes: price, cost or warning.
export function changeWords({ field, from, to }, unit) {
  const written = field === "warning" ? (milli) => (milli === null ? NOTHING_BEFORE : formatQuantity(milli, unit)) : amount;
  return t(`upload.was.${field}`, { old: written(from), new: written(to) });
}

export const MARK_WORDS = Object.freeze({
  [MARK_CODES.priceBelowCost]: () => t("upload.belowCost"),
  // The same line as the change itself.
  [MARK_CODES.farFromBefore]: (mark) => changeWords(mark),
  [MARK_CODES.similarName]: ({ name }) => t("upload.closeTo", { item: name }),
  [MARK_CODES.nameTwice]: () => t("upload.nameTwice")
});

export const SAVE_WORDS = Object.freeze({
  [SAVE_CODES.otherShop]: () => t("upload.otherShop"),
  [SAVE_CODES.notAllowed]: () => t("upload.ownerOnly"),
  // { date }: dd/mm/yyyy of its savedAt. A question, not an error.
  [SAVE_CODES.sameFile]: ({ date }) => t("upload.sameFile", { date }),
  [SAVE_CODES.checkAgain]: () => t("upload.checkAgain"),
  [SAVE_CODES.nothingToSave]: () => t("upload.nothingToSave"),
  // Only a stock file has a date, and Upload stock has no screen yet: its words are still to come.
  [SAVE_CODES.dateNotValid]: null,
  [SAVE_CODES.uploadIdUsed]: notSaved,
  [SAVE_CODES.storageFull]: () => t("sell.storageFull"),
  [SAVE_CODES.timedOut]: notSaved,
  [SAVE_CODES.unknown]: () => t("upload.saveUnknown"),
  [SAVE_CODES.failed]: notSaved
});

export const SAVE_NOTE_WORDS = Object.freeze({
  [SAVE_NOTE_CODES.costsLeftOut]: () => t("upload.costsNotSaved")
});
