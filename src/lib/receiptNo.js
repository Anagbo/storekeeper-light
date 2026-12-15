// The server rule for a transaction's receipt_no (contract README, Receipt identity part 4): 1 to 24
// characters, A-Z, a-z, 0-9 and "-" only. Any other value makes the whole sale event invalid.
export const RECEIPT_NO_PATTERN = /^[A-Za-z0-9-]{1,24}$/;

export function isReceiptNo(value) {
  return typeof value === "string" && RECEIPT_NO_PATTERN.test(value);
}
