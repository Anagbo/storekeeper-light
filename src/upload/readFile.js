import { FILE_CODES } from "./codes.js";
import { MAX_UPLOAD_BYTES } from "./format.js";

const refuse = (code, details = {}) => ({ problem: { code, ...details } });

const startsWith = (bytes, ...expected) => expected.every((byte, index) => bytes[index] === byte);

// "Unicode text" has a mark in front, or (without one) a zero in every second byte of plain letters.
function isUtf16(bytes) {
  if (startsWith(bytes, 0xff, 0xfe) || startsWith(bytes, 0xfe, 0xff)) return true;
  const length = Math.min(bytes.length, 200);
  const zeros = [0, 0];
  for (let index = 0; index < length; index += 1) if (bytes[index] === 0) zeros[index % 2] += 1;
  const half = Math.floor(length / 2);
  return half > 0 && Math.min(...zeros) === 0 && Math.max(...zeros) >= half * 0.8;
}

// The text of the bytes, or why they are not a text file. UTF-8 strictly, otherwise Windows-1252 (what
// Excel writes for a plain CSV); both never fail on what is left after the checks.
export function decodeUpload(bytes) {
  if (!bytes.length) return refuse(FILE_CODES.empty);
  // All four bytes: a text file may start with the letters PK.
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) return refuse(FILE_CODES.excel);
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) return refuse(FILE_CODES.pdf);
  if (isUtf16(bytes)) return refuse(FILE_CODES.utf16);
  if (bytes.includes(0)) return refuse(FILE_CODES.notText);
  const content = startsWith(bytes, 0xef, 0xbb, 0xbf) ? bytes.subarray(3) : bytes;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    // stream: one byte is one character, so it changes nothing in a browser; without it some versions of
    // Node (the tests) give control characters for 80 to 9F.
    text = new TextDecoder("windows-1252").decode(content, { stream: true });
  }
  return text.trim() ? { text } : refuse(FILE_CODES.empty);
}

// `file` is a File: { name, size, arrayBuffer() }. The type the phone reports is not looked at: phones
// give a CSV many types. The size is checked before anything is read.
export async function readUploadText(file) {
  const name = String(file?.name ?? "");
  if (!/\.csv$/i.test(name.trim())) return refuse(FILE_CODES.notCsv, { name });
  if (file.size > MAX_UPLOAD_BYTES) return refuse(FILE_CODES.tooBig, { size: file.size, max: MAX_UPLOAD_BYTES });
  if (file.size === 0) return refuse(FILE_CODES.empty);
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return refuse(FILE_CODES.unreadable);
  }
  return decodeUpload(bytes);
}
