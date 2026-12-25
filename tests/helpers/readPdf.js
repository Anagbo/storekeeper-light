import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

// Reads a file of src/pos/invoice/pdfWriter.js back as a PDF program does: startxref, the xref table, the
// objects at its offsets, the page tree, and the text of each page through the ToUnicode maps.

const FONTS = new URL("../../src/pos/invoice/fonts/", import.meta.url);
export const invoiceFonts = () => ({
  regular: { name: "StoreKeeperInvoice-Regular", bytes: new Uint8Array(readFileSync(new URL("StoreKeeperInvoice-Regular.ttf", FONTS))) },
  bold: { name: "StoreKeeperInvoice-Bold", bytes: new Uint8Array(readFileSync(new URL("StoreKeeperInvoice-Bold.ttf", FONTS))) }
});

// Set INVOICE_PDF_DIR=<folder> to keep the sample invoices of the tests, to look at.
export function keepSample(name, bytes) {
  const folder = process.env.INVOICE_PDF_DIR;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), bytes);
}

const utf16 = (hex) => String.fromCharCode(...hex.match(/.{4}/g).map((part) => parseInt(part, 16)));

export function readPdf(bytes) {
  const file = Buffer.from(bytes);
  const raw = file.toString("latin1");
  assert.match(raw, /^%PDF-1\.\d\n/);
  assert.match(raw, /%%EOF\n?$/);
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(raw)[1]);
  assert.equal(raw.slice(start, start + 5), "xref\n", "startxref points at the table");
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(raw.slice(start, start + 40));
  assert.equal(first, "0");
  const table = start + `xref\n0 ${count}\n`.length;
  const objects = new Map();
  for (let number = 0; number < Number(count); number += 1) {
    const entry = raw.slice(table + number * 20, table + number * 20 + 20);
    assert.match(entry, number ? /^\d{10} 00000 n \n$/ : /^0000000000 65535 f \n$/);
    if (!number) continue;
    const offset = Number(entry.slice(0, 10));
    const head = `${number} 0 obj\n`;
    assert.equal(raw.slice(offset, offset + head.length), head, `the offset of object ${number}`);
    const body = offset + head.length;
    const dictionary = raw.slice(body, raw.indexOf("\n", body));
    const object = { dictionary };
    const length = /\/Length (\d+)/.exec(dictionary);
    if (length) {
      const from = body + dictionary.length + "\nstream\n".length;
      const packed = file.subarray(from, from + Number(length[1]));
      assert.equal(raw.slice(from + packed.length, from + packed.length + 11), "\nendstream\n", `the length of stream ${number}`);
      object.stream = dictionary.includes("/FlateDecode") ? inflateSync(packed) : packed;
    }
    objects.set(number, object);
  }
  const ref = (dictionary, name) => objects.get(Number(new RegExp(`/${name} \\[?(\\d+) 0 R`).exec(dictionary)[1]));

  const trailer = raw.slice(raw.indexOf("trailer", start));
  assert.equal(/\/Size (\d+)/.exec(trailer)[1], count);
  const title = utf16(/\/Title <FEFF([0-9A-F]*)>/.exec(ref(trailer, "Info").dictionary)[1] || "0000").replace("\0", "");
  const tree = ref(ref(trailer, "Root").dictionary, "Pages").dictionary;
  const kids = [...(/\/Kids \[([^\]]*)\]/.exec(tree)[1]).matchAll(/(\d+) 0 R/g)].map(([, number]) => objects.get(Number(number)));
  assert.equal(Number(/\/Count (\d+)/.exec(tree)[1]), kids.length);

  const pages = kids.map(({ dictionary }) => {
    const fonts = Object.fromEntries([...dictionary.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name, number]) => {
      const type0 = objects.get(Number(number)).dictionary;
      const map = ref(type0, "ToUnicode").stream.toString("latin1");
      return [name, {
        name: /\/BaseFont \/(\S+)/.exec(type0)[1],
        characters: new Map([...map.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)].flatMap(([, rows]) => [...rows.matchAll(/^<([0-9A-F]{4})> <([0-9A-F]+)>$/gm)]).map(([, glyph, text]) => [glyph, utf16(text)]))
      }];
    }));
    const content = ref(dictionary, "Contents").stream.toString("latin1");
    const texts = [...content.matchAll(/BT \/(F\d+) (\S+) Tf .*? 1 0 0 1 (\S+) (\S+) Tm <([0-9A-F]*)> Tj ET/g)].map(([, font, size, x, y, codes]) => ({
      font: fonts[font].name,
      size: Number(size),
      x: Number(x),
      y: Number(y),
      text: codes.match(/.{4}/g).map((glyph) => fonts[font].characters.get(glyph) ?? "\uFFFD").join("")
    }));
    return { dictionary, content, texts, text: texts.map(({ text }) => text).join("\n") };
  });
  const fontFiles = [...objects.values()].filter(({ dictionary }) => dictionary.includes("/FontFile2")).map(({ dictionary }) => ref(dictionary, "FontFile2").stream);
  return { raw, objects: [...objects.values()], pages, fontFiles, title };
}
