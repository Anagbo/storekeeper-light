import { can } from "../sync/role.js";
import { SAVE_CODES } from "./codes.js";

// How the save and the undo of an upload say no: with a code (SAVE_CODES), never with words, and never by throwing at
// the screen.
class UploadRefused extends Error {
  constructor(code, details = {}) {
    super(`The upload was refused: ${code}.`);
    this.name = "UploadRefused";
    this.problem = { code, ...details };
  }
}

export const refuse = (code, details) => { throw new UploadRefused(code, details); };

export function assertMay(...names) {
  for (const needs of names) if (!can(needs)) refuse(SAVE_CODES.notAllowed, { needs });
}

// Dexie wraps it: in a failed bulk write, or when the transaction could not be finished.
const isStorageFull = (error) => Boolean(error) &&
  (error.name === "QuotaExceededError" || isStorageFull(error.inner) || (error.failures ?? []).some(isStorageFull));

const CODE_OF_ERROR = Object.freeze({
  SaveAttemptMismatchError: SAVE_CODES.uploadIdUsed,
  SaveTimeoutError: SAVE_CODES.timedOut,
  SaveOutcomeUnknownError: SAVE_CODES.unknown
});

export function problemOf(error) {
  if (error instanceof UploadRefused) return error.problem;
  if (isStorageFull(error)) return { code: SAVE_CODES.storageFull };
  if (Object.hasOwn(CODE_OF_ERROR, error?.name)) return { code: CODE_OF_ERROR[error.name] };
  console.error("The upload could not be saved or undone.", error);
  return { code: SAVE_CODES.failed };
}
