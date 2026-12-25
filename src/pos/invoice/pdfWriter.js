// A small PDF writer for the invoice (rules_global.invoice): text in embedded TrueType fonts, lines and
// filled shapes, several pages. No library and no browser API: the caller passes the font bytes and, where
// it has one, a deflate function (zlib format). Text stays real text: a ToUnicode map lets the reader
// select, copy and search it. Positions are points from the TOP left of the page; the y of a text is its
// baseline.

const encoder = new TextEncoder();
const hex4 = (value) => value.toString(16).toUpperCase().padStart(4, "0");
const num = (value) => String(Number(value.toFixed(3)));
const CURVE = 0.5523; // a quarter circle as one Bézier curve

// What the writer needs of a TrueType file: the tables head, hhea, maxp, hmtx and cmap (formats 4 and 12).
export function readTrueType(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = {};
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const record = 12 + index * 16;
    tables[String.fromCharCode(...bytes.subarray(record, record + 4))] = view.getUint32(record + 8);
  }
  for (const name of ["head", "hhea", "maxp", "hmtx", "cmap"]) {
    if (tables[name] === undefined) throw new TypeError(`The font has no ${name} table.`);
  }
  const { head, hhea, hmtx } = tables;
  const unitsPerEm = view.getUint16(head + 18);
  const glyphCount = view.getUint16(tables.maxp + 4);
  const metricCount = view.getUint16(hhea + 34);
  const scaled = (value) => Math.round((value * 1000) / unitsPerEm);
  // Glyphs after the last metric have its width.
  const widths = Array.from({ length: glyphCount }, (_, glyph) => scaled(view.getUint16(hmtx + Math.min(glyph, metricCount - 1) * 4)));
  return {
    bytes,
    widths,
    glyphs: readCmap(view, tables.cmap),
    ascent: scaled(view.getInt16(hhea + 4)),
    descent: scaled(view.getInt16(hhea + 6)),
    box: [36, 38, 40, 42].map((offset) => scaled(view.getInt16(head + offset)))
  };
}

// Code point -> glyph id, from every Unicode subtable of format 4 or 12.
function readCmap(view, cmap) {
  const glyphs = new Map();
  const add = (code, glyph) => { if (glyph && !glyphs.has(code)) glyphs.set(code, glyph); };
  for (let index = 0; index < view.getUint16(cmap + 2); index += 1) {
    const record = cmap + 4 + index * 8;
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
    const table = cmap + view.getUint32(record + 4);
    const format = view.getUint16(table);
    if (format === 4) {
      const segments = view.getUint16(table + 6) / 2;
      const ends = table + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const offsets = deltas + segments * 2;
      for (let segment = 0; segment < segments; segment += 1) {
        const start = view.getUint16(starts + segment * 2);
        const end = view.getUint16(ends + segment * 2);
        const delta = view.getUint16(deltas + segment * 2);
        const offsetAt = offsets + segment * 2;
        const offset = view.getUint16(offsetAt);
        for (let code = start; code <= end && code !== 0xffff; code += 1) {
          const glyph = offset ? view.getUint16(offsetAt + offset + (code - start) * 2) : code;
          add(code, offset && !glyph ? 0 : (glyph + delta) & 0xffff);
        }
      }
    } else if (format === 12) {
      for (let group = 0; group < view.getUint32(table + 12); group += 1) {
        const at = table + 16 + group * 12;
        const start = view.getUint32(at);
        for (let code = start; code <= view.getUint32(at + 4); code += 1) add(code, view.getUint32(at + 8) + code - start);
      }
    }
  }
  return glyphs;
}

// fonts: { regular: { name, bytes }, bold: { name, bytes } }, any keys: a text names its font by key.
export function createPdf({ fonts, width, height, title = "" }) {
  const faces = new Map(Object.entries(fonts).map(([key, { name, bytes }], index) => [key, { ...readTrueType(bytes), name, resource: `F${index + 1}`, used: new Map() }]));
  const pages = [];
  let missing = 0;

  const faceOf = (key) => {
    const face = faces.get(key);
    if (!face) throw new TypeError(`No font "${key}".`);
    return face;
  };
  const glyphOf = (face, character) => face.glyphs.get(character.codePointAt(0)) ?? 0;

  function measure(text, { font, size }) {
    const face = faceOf(font);
    let total = 0;
    for (const character of text) total += face.widths[glyphOf(face, character)];
    return (total * size) / 1000;
  }

  const colour = (value, operator) => {
    const parts = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    if (!parts) throw new TypeError(`Not a colour: ${value}`);
    return `${parts.slice(1).map((part) => num(parseInt(part, 16) / 255)).join(" ")} ${operator}`;
  };

  function addPage() {
    const content = [];
    pages.push(content);
    const up = (y) => num(height - y);

    return {
      // align "right": x is where the text ends. Returns the width of the text.
      text(value, x, y, { font, size, color, align = "left" }) {
        const face = faceOf(font);
        const textWidth = measure(value, { font, size });
        let codes = "";
        for (const character of value) {
          const glyph = glyphOf(face, character);
          if (glyph === 0) missing += 1;
          else if (!face.used.has(glyph)) face.used.set(glyph, character);
          codes += hex4(glyph);
        }
        if (codes) content.push(`BT /${face.resource} ${num(size)} Tf ${colour(color, "rg")} 1 0 0 1 ${num(align === "right" ? x - textWidth : x)} ${up(y)} Tm <${codes}> Tj ET`);
        return textWidth;
      },
      line(x1, y1, x2, y2, { color, thickness = 1 }) {
        content.push(`${colour(color, "RG")} ${num(thickness)} w ${num(x1)} ${up(y1)} m ${num(x2)} ${up(y2)} l S`);
      },
      // A rectangle, filled, or with a border only (stroke); radius rounds its corners.
      rect(x, y, w, h, { fill, stroke, thickness = 1, radius = 0 }) {
        const right = x + w;
        const bottom = y + h;
        const near = radius * (1 - CURVE);
        const point = (px, py) => `${num(px)} ${up(py)}`;
        const path = radius === 0
          ? `${num(x)} ${up(bottom)} ${num(w)} ${num(h)} re`
          : [
              `${point(x + radius, y)} m ${point(right - radius, y)} l`,
              `${point(right - near, y)} ${point(right, y + near)} ${point(right, y + radius)} c`,
              `${point(right, bottom - radius)} l`,
              `${point(right, bottom - near)} ${point(right - near, bottom)} ${point(right - radius, bottom)} c`,
              `${point(x + radius, bottom)} l`,
              `${point(x + near, bottom)} ${point(x, bottom - near)} ${point(x, bottom - radius)} c`,
              `${point(x, y + radius)} l`,
              `${point(x, y + near)} ${point(x + near, y)} ${point(x + radius, y)} c h`
            ].join(" ");
        if (fill) content.push(`${colour(fill, "rg")} ${path} f`);
        if (stroke) content.push(`${colour(stroke, "RG")} ${num(thickness)} w ${path} S`);
      }
    };
  }

  // The file. deflate: async (Uint8Array) => Uint8Array in zlib format, or nothing (streams as they are).
  async function save(deflate) {
    const objects = []; // object n is objects[n - 1]
    const reserve = () => objects.push(null);
    const stream = async (bytes, entries = "") => {
      const packed = deflate ? await deflate(bytes) : bytes;
      return [`<< /Length ${packed.length}${deflate ? " /Filter /FlateDecode" : ""}${entries} >>\nstream\n`, packed, "\nendstream"];
    };

    const catalog = reserve();
    const tree = reserve();
    const info = reserve();
    const fontRefs = [];
    for (const face of faces.values()) {
      const [type0, descendant, descriptor, file, unicode] = [reserve(), reserve(), reserve(), reserve(), reserve()];
      fontRefs.push(`/${face.resource} ${type0} 0 R`);
      objects[type0 - 1] = [`<< /Type /Font /Subtype /Type0 /BaseFont /${face.name} /Encoding /Identity-H /DescendantFonts [${descendant} 0 R] /ToUnicode ${unicode} 0 R >>`];
      objects[descendant - 1] = [`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${face.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW 1000 /W [0 [${face.widths.join(" ")}]] >>`];
      objects[descriptor - 1] = [`<< /Type /FontDescriptor /FontName /${face.name} /Flags 4 /FontBBox [${face.box.join(" ")}] /ItalicAngle 0 /Ascent ${face.ascent} /Descent ${face.descent} /CapHeight ${face.ascent} /StemV 80 /FontFile2 ${file} 0 R >>`];
      objects[file - 1] = await stream(face.bytes, ` /Length1 ${face.bytes.length}`);
      objects[unicode - 1] = await stream(encoder.encode(toUnicodeMap(face.used)));
    }
    const kids = [];
    for (const content of pages) {
      const [page, body] = [reserve(), reserve()];
      kids.push(`${page} 0 R`);
      objects[page - 1] = [`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(width)} ${num(height)}] /Resources << /Font << ${fontRefs.join(" ")} >> >> /Contents ${body} 0 R >>`];
      objects[body - 1] = await stream(encoder.encode(content.join("\n")));
    }
    objects[catalog - 1] = [`<< /Type /Catalog /Pages ${tree} 0 R >>`];
    objects[tree - 1] = [`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`];
    objects[info - 1] = [`<< /Title <FEFF${utf16(title)}> >>`];

    const parts = [];
    let length = 0;
    const write = (part) => {
      const bytes = typeof part === "string" ? encoder.encode(part) : part;
      parts.push(bytes);
      length += bytes.length;
    };
    write("%PDF-1.7\n");
    write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // tells other programs the file is binary
    const offsets = objects.map((object, index) => {
      const offset = length;
      write(`${index + 1} 0 obj\n`);
      object.forEach(write);
      write("\nendobj\n");
      return offset;
    });
    const xref = length;
    write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
    for (const offset of offsets) write(`${String(offset).padStart(10, "0")} 00000 n \n`);
    write(`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const file = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      file.set(part, at);
      at += part.length;
    }
    return file;
  }

  return {
    addPage,
    measure,
    save,
    // How many characters no font had (each is drawn as the font's own empty box).
    get missingCharacters() { return missing; }
  };
}

const utf16 = (text) => Array.from({ length: text.length }, (_, index) => hex4(text.charCodeAt(index))).join("");

// Glyph id -> text, for copy and search.
function toUnicodeMap(used) {
  const rows = [...used].sort(([left], [right]) => left - right).map(([glyph, character]) => `<${hex4(glyph)}> <${utf16(character)}>`);
  const blocks = [];
  for (let index = 0; index < rows.length; index += 100) {
    const block = rows.slice(index, index + 100);
    blocks.push(`${block.length} beginbfchar\n${block.join("\n")}\nendbfchar`);
  }
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    ...blocks,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end"
  ].join("\n");
}
