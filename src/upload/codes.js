// Everything the reader can say about a file, as codes; the screens hold the words. A row code comes
// as { code, field?, value? ... }: field is a column key of format.js, value is the cell as typed.

// The whole file is refused.
export const FILE_CODES = Object.freeze({
  notCsv: "not_csv", // { name } the file name does not end in .csv
  tooBig: "file_too_big", // { size, max } in bytes
  empty: "file_empty", // no bytes, or only spaces
  unreadable: "file_unreadable", // the phone could not read the file
  wrongKind: "wrong_kind", // { heading } made from the other template: items for stock, or stock for items
  excel: "file_is_excel", // starts with the four bytes of a zip (xlsx)
  pdf: "file_is_pdf",
  notText: "file_not_text", // holds zero bytes
  utf16: "file_utf16", // saved as "Unicode text"
  quoteOpen: "quote_not_closed", // { row } a quote opens in that row and never closes
  columnMissing: "column_missing", // { fields, headings }
  columnTwice: "column_twice", // { field, heading }
  tooManyRows: "too_many_rows", // { count, max }
  noRows: "no_rows" // only the headings or empty rows
});

// The row is left out until the file is corrected.
export const PROBLEM_CODES = Object.freeze({
  exampleRow: "example_row", // an example row of the template, left unchanged: the only problem of its row
  nameMissing: "name_missing",
  nameTooLong: "name_too_long", // { length, max }
  nameChangedByExcel: "name_changed_by_excel", // looks like a date or like 1.23E+11
  nameTwice: "name_twice", // { rows } items file: the other rows with this name
  rowTooWide: "row_too_wide", // filled cells after the last heading: a separator inside a cell without quotes
  unclear: "number_unclear", // also 1.250 where it can mean two things
  tooManyDecimals: "too_many_decimals",
  negative: "number_negative",
  tooHigh: "number_too_high",
  noDecimals: "decimals_not_allowed", // { unit } a quantity or warning with decimals, not kg or litre
  priceZero: "price_zero", // items file only
  quantityMissing: "quantity_missing", // stock file only
  quantityZero: "quantity_zero", // stock file only
  unitUnknown: "unit_unknown"
});

// What a row without problems is. The last three are left out.
export const OUTCOMES = Object.freeze({
  new: "new",
  same: "same",
  changed: "changed",
  arrived: "arrived", // stock file: found and counted
  fitsTwo: "fits_two", // the name fits two or more items of the shop
  notFound: "not_found", // stock file; with `closest` when one item is clearly close
  notCounted: "not_counted" // stock file; the item has counting off
});

// Something in the row is not used; the row itself is.
export const NOTE_CODES = Object.freeze({
  quantityNotUsed: "quantity_not_used", // items file, the item exists already
  warningNotUsed: "warning_not_used", // the item is not counted
  unitNotUsed: "unit_not_used" // { value, unit } items file, the item exists with another unit
});

// Allowed, but worth a second look.
export const MARK_CODES = Object.freeze({
  priceBelowCost: "price_below_cost", // { pricePesewas, costPesewas }
  farFromBefore: "far_from_before", // { field, from, to } 10 times higher or lower, or more
  similarName: "similar_name", // { itemId, name } a new item, and the shop has one with nearly this name
  nameTwice: "name_twice" // { rows } stock file: both rows are kept
});

// Why a checked file was not saved. Nothing of it was, except with `unknown`, where the phone cannot tell.
export const SAVE_CODES = Object.freeze({
  otherShop: "other_shop", // another shop is open now than when the file was read
  notAllowed: "not_allowed", // { needs } the capability that is missing
  sameFile: "same_file", // { uploadId, savedAt } saved before, on this phone or another; the owner may agree
  checkAgain: "check_again", // { rows } the items changed since: these rows are not what the owner saw
  nothingToSave: "nothing_to_save",
  dateNotValid: "date_not_valid", // stock file: not a day from 60 days back to today
  uploadIdUsed: "upload_id_used", // this uploadId saved something else before
  storageFull: "storage_full",
  timedOut: "save_timed_out", // cancelled at the time limit
  unknown: "save_unknown", // past the time limit without an answer: try again with the SAME uploadId
  failed: "save_failed" // any other error
});

// Why an upload was not undone, besides the codes above. Nothing was undone.
export const UNDO_CODES = Object.freeze({
  gone: "undo_gone", // undone already, or no longer among the uploads this phone keeps
  otherNumbers: "undo_other_numbers" // { goBack, stay } not the numbers the person saw: ask again with these
});

// Why a row of an upload stays as it is.
export const STAY_CODES = Object.freeze({
  sold: "sold", // a new item
  tooFew: "too_few", // stock: more was sold since than would be left without these goods
  counted: "counted", // counted or adjusted since; a new item: any stock record but its starting count
  changed: "changed", // the item no longer has what the upload gave it, or is not counted any more
  corrected: "corrected", // stock: the delivery line was corrected
  deleted: "deleted",
  notAllowed: "not_allowed" // only a cost would go back, and the person may not set costs
});

// Said about a file that was saved.
export const SAVE_NOTE_CODES = Object.freeze({
  costsLeftOut: "costs_left_out" // { rows } the person may not set costs
});
