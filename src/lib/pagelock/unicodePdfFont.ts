/**
 * Zero-dependency PDF 1.4 Type0 (/Identity-H) + /ToUnicode CMap + minimal valid
 * blank-glyph TrueType font builder.
 *
 * Used strictly as an invisible selectable/searchable text overlay (PDF rendering mode `3 Tr`)
 * over high-DPI browser-shaped multilingual raster lines (Tamil, Hindi, Indic scripts, ₹, math,
 * arrows, emoji). Keeps 100% faithful HarfBuzz/DirectWrite glyph shaping while making every word
 * highlightable, copy-pasteable, and searchable inside Chrome, Edge, Acrobat, Preview, and pdf.js
 * with zero external libraries, zero DOM hacks, and zero backend dependencies.
 */

export interface SelectableTextRun {
  text: string;
  /** Left X in document CSS px */
  x: number;
  /** Width in document CSS px */
  w: number;
  /** Alphabetic baseline Y in document CSS px */
  baselineY: number;
  /** Font size in CSS px */
  fontSizePx: number;
  /** True when a trailing space separates this word from the next run on the same line */
  trailingSpace?: boolean;
}

export interface UnicodeCidEntry {
  cid: number;
  codePoint: number;
  /** Uppercase UTF-16BE hex string (4 hex digits for BMP, 8 hex digits for surrogate pairs) */
  utf16BeHex: string;
}

function toHex4(n: number): string {
  return (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Encodes a JS string into a PDF UTF-16BE hex string WITH BOM (`<FEFF...>`),
 * suitable for `/ActualText` marked-content dictionaries.
 */
export function encodePdfUtf16BeHex(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += toHex4(text.charCodeAt(i));
  }
  return `<${hex}>`;
}

/**
 * Encodes a single Unicode code point (BMP or supplementary plane like emoji)
 * into uppercase UTF-16BE hex without BOM, suitable for `/ToUnicode` CMap entries.
 */
function codePointToUtf16BeHex(cp: number): string {
  if (cp <= 0xffff) return toHex4(cp);
  const adjusted = cp - 0x10000;
  const high = 0xd800 + (adjusted >> 10);
  const low = 0xdc00 + (adjusted & 0x3ff);
  return `${toHex4(high)}${toHex4(low)}`;
}

/**
 * Tracks all unique Unicode code points used in invisible selectable text overlays
 * across a single PDF document and assigns sequential Identity-H CIDs starting at 1.
 */
export class UnicodeTextRegistry {
  private readonly map = new Map<number, UnicodeCidEntry>();
  private readonly ordered: UnicodeCidEntry[] = [];

  constructor() {
    // Always reserve CID 1 for U+0020 (space) for clean word separation during selection/copy
    this.registerCodePoint(0x0020);
  }

  registerCodePoint(cp: number): number {
    const existing = this.map.get(cp);
    if (existing) return existing.cid;
    const cid = this.ordered.length + 1;
    // Clamp below 0xFFFF limit of 16-bit Identity-H CIDs
    if (cid > 0xfffe) return 1;
    const entry: UnicodeCidEntry = {
      cid,
      codePoint: cp,
      utf16BeHex: codePointToUtf16BeHex(cp),
    };
    this.map.set(cp, entry);
    this.ordered.push(entry);
    return cid;
  }

  registerText(text: string): number[] {
    const cids: number[] = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === undefined || cp === 0xfeff) continue;
      cids.push(this.registerCodePoint(cp));
    }
    return cids;
  }

  encodeWordToCidHex(text: string): { hex: string; cidCount: number } {
    const cids = this.registerText(text);
    let hex = '';
    for (const cid of cids) hex += toHex4(cid);
    return { hex: `<${hex}>`, cidCount: cids.length };
  }

  get spaceCidHex(): string {
    return `<${toHex4(1)}>`;
  }

  get numGlyphs(): number {
    // GID 0 = .notdef (empty), GID 1 = simple 4-point bounding-box contour shared by all CIDs via CIDToGIDMap
    return 2;
  }

  get maxCid(): number {
    return this.ordered.length;
  }

  get entries(): readonly UnicodeCidEntry[] {
    return this.ordered;
  }
}

/**
 * Generates a PDF `/CIDToGIDMap` binary stream mapping every CID `1..maxCid`
 * to GID `1` (the real 4-point bounding-box contour inside our GlyphlessFont TrueType stream),
 * while CID `0` maps to `.notdef` (GID `0`).
 */
export function buildCidToGidMapStream(maxCid: number): Uint8Array {
  const count = Math.max(1, Math.min(0xfffe, maxCid));
  const map = new Uint8Array((count + 1) * 2);
  for (let cid = 1; cid <= count; cid++) {
    map[cid * 2] = 0x00;
    map[cid * 2 + 1] = 0x01;
  }
  return map;
}

/**
 * Generates a PDF 1.4 spec-compliant `/ToUnicode` CMap stream.
 * Chunks mappings in blocks of at most 100 entries per `beginbfchar` section as required by the CMap spec.
 */
export function buildToUnicodeCmap(entries: readonly UnicodeCidEntry[]): string {
  const lines: string[] = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /LumaUnicode-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];

  const chunkSize = 100;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const slice = entries.slice(i, i + chunkSize);
    lines.push(`${slice.length} beginbfchar`);
    for (const entry of slice) {
      lines.push(`<${toHex4(entry.cid)}> <${entry.utf16BeHex}>`);
    }
    lines.push('endbfchar');
  }

  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Minimal valid blank-glyph TrueType (SFNT) binary builder
// ---------------------------------------------------------------------------

function writeU16(buf: Uint8Array, off: number, val: number): void {
  buf[off] = (val >>> 8) & 0xff;
  buf[off + 1] = val & 0xff;
}

function writeI16(buf: Uint8Array, off: number, val: number): void {
  writeU16(buf, off, val < 0 ? val + 0x10000 : val);
}

function writeU32(buf: Uint8Array, off: number, val: number): void {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function readU32(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function calcTableChecksum(data: Uint8Array): number {
  let sum = 0;
  const paddedLen = Math.ceil(data.length / 4) * 4;
  for (let i = 0; i < paddedLen; i += 4) {
    const b0 = data[i] ?? 0;
    const b1 = data[i + 1] ?? 0;
    const b2 = data[i + 2] ?? 0;
    const b3 = data[i + 3] ?? 0;
    sum = (sum + (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * Synthesizes a compact, standards-compliant Tesseract-style GlyphlessFont TrueType (SFNT)
 * binary (2 glyphs: GID 0 = empty `.notdef`, GID 1 = simple 4-point rectangular contour
 * `[0, -200, 500, 800]` with advance width 500/1000 em).
 *
 * A non-empty glyph contour at GID 1 is essential for Chrome PDFium, Edge, Acrobat, and
 * macOS Preview: empty 0-byte glyphs yield an empty FreeType bbox `(0,0,0,0)` and break
 * drag-selection highlight rectangles, while PDF text rendering mode `3 Tr` keeps the
 * real contour 100% invisible on screen and print.
 */
export function buildMinimalBlankTrueTypeFont(_numGlyphs?: number): Uint8Array {
  const count = 2; // GID 0 = .notdef, GID 1 = shared bounding-box contour
  const unitsPerEm = 1000;
  const advanceWidth = 500;
  const ascent = 800;
  const descent = -200;

  // 1. OS/2 (version 1, 86 bytes)
  const os2 = new Uint8Array(86);
  writeU16(os2, 0, 1); // version
  writeI16(os2, 2, advanceWidth); // xAvgCharWidth
  writeU16(os2, 4, 400); // usWeightClass
  writeU16(os2, 6, 5); // usWidthClass (normal)
  writeU16(os2, 8, 0); // fsType (installable)
  writeI16(os2, 62, 0x0040); // fsSelection (REGULAR)
  writeU16(os2, 64, 0x0020); // usFirstCharIndex
  writeU16(os2, 66, 0x0020); // usLastCharIndex
  writeI16(os2, 68, ascent); // sTypoAscender
  writeI16(os2, 70, descent); // sTypoDescender
  writeI16(os2, 72, 0); // sTypoLineGap
  writeU16(os2, 74, ascent); // usWinAscent
  writeU16(os2, 76, -descent); // usWinDescent
  writeU32(os2, 78, 1); // ulCodePageRange1 (Latin 1)

  // 2. cmap (format 4 mapping U+0020 -> GID 1)
  const cmap = new Uint8Array(44);
  writeU16(cmap, 0, 0); // version
  writeU16(cmap, 2, 1); // numTables
  writeU16(cmap, 4, 3); // platformID (Windows)
  writeU16(cmap, 6, 1); // encodingID (Unicode BMP)
  writeU32(cmap, 8, 12); // offset to subtable
  // Format 4 subtable (32 bytes)
  writeU16(cmap, 12, 4); // format
  writeU16(cmap, 14, 32); // length
  writeU16(cmap, 16, 0); // language
  writeU16(cmap, 18, 4); // segCountX2 (2 segments: U+0020 and sentinel 0xFFFF)
  writeU16(cmap, 20, 4); // searchRange
  writeU16(cmap, 22, 1); // entrySelector
  writeU16(cmap, 24, 0); // rangeShift
  writeU16(cmap, 26, 0x0020); // endCount[0]
  writeU16(cmap, 28, 0xffff); // endCount[1]
  writeU16(cmap, 30, 0); // reservedPad
  writeU16(cmap, 32, 0x0020); // startCount[0]
  writeU16(cmap, 34, 0xffff); // startCount[1]
  writeI16(cmap, 36, 1 - 0x0020); // idDelta[0]
  writeI16(cmap, 38, 1); // idDelta[1]
  writeU16(cmap, 40, 0); // idRangeOffset[0]
  writeU16(cmap, 42, 0); // idRangeOffset[1]

  // 3. glyf (GID 0 empty; GID 1 = simple 4-point contour rectangle [0,-200] -> [500,-200] -> [500,800] -> [0,800])
  const glyph1 = new Uint8Array([
    0x00, 0x01, // numberOfContours = 1
    0x00, 0x00, // xMin = 0
    0xff, 0x38, // yMin = -200
    0x01, 0xf4, // xMax = 500
    0x03, 0x20, // yMax = 800
    0x00, 0x03, // endPtsOfContours[0] = 3 (4 points)
    0x00, 0x00, // instructionLength = 0
    0x11, // P0: on-curve, x-same(dx=0), y int16
    0x21, // P1: on-curve, x int16, y-same(dy=0)
    0x11, // P2: on-curve, x-same(dx=0), y int16
    0x21, // P3: on-curve, x int16, y-same(dy=0)
    0x01, 0xf4, // dx P1 = +500
    0xfe, 0x0c, // dx P3 = -500
    0xff, 0x38, // dy P0 = -200
    0x03, 0xe8, // dy P2 = +1000
  ]);
  const glyf = new Uint8Array(28); // padded to even byte length for short loca
  glyf.set(glyph1, 0);

  // 4. head (54 bytes)
  const head = new Uint8Array(54);
  writeU32(head, 0, 0x00010000); // major.minor version
  writeU32(head, 4, 0x00010000); // fontRevision
  writeU32(head, 8, 0); // checkSumAdjustment (filled below)
  writeU32(head, 12, 0x5f0f3cf5); // magicNumber
  writeU16(head, 16, 0x000b); // flags
  writeU16(head, 18, unitsPerEm);
  writeI16(head, 36, 0); // xMin
  writeI16(head, 38, descent); // yMin
  writeI16(head, 40, advanceWidth); // xMax
  writeI16(head, 42, ascent); // yMax
  writeU16(head, 44, 0); // macStyle
  writeU16(head, 46, 8); // lowestRecPPEM
  writeI16(head, 48, 2); // fontDirectionHint
  writeI16(head, 50, 0); // indexToLocFormat = 0 (short uint16/2 offsets)
  writeI16(head, 52, 0); // glyphDataFormat

  // 5. hhea (36 bytes)
  const hhea = new Uint8Array(36);
  writeU32(hhea, 0, 0x00010000); // version
  writeI16(hhea, 4, ascent);
  writeI16(hhea, 6, descent);
  writeI16(hhea, 8, 0); // lineGap
  writeU16(hhea, 10, advanceWidth); // advanceWidthMax
  writeI16(hhea, 12, 0); // minLeftSideBearing
  writeI16(hhea, 14, 0); // minRightSideBearing
  writeI16(hhea, 16, advanceWidth); // xMaxExtent
  writeI16(hhea, 18, 1); // caretSlopeRise
  writeI16(hhea, 20, 0); // caretSlopeRun
  writeU16(hhea, 34, count); // numberOfHMetrics

  // 6. hmtx (4 bytes * numGlyphs)
  const hmtx = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    writeU16(hmtx, i * 4, advanceWidth);
    writeI16(hmtx, i * 4 + 2, 0);
  }

  // 7. loca (short format: GID 0 empty [0..0], GID 1 [0..28 => 14 uint16 units])
  const loca = new Uint8Array((count + 1) * 2);
  writeU16(loca, 0, 0);
  writeU16(loca, 2, 0);
  writeU16(loca, 4, 14);

  // 8. maxp (version 1.0, 32 bytes)
  const maxp = new Uint8Array(32);
  writeU32(maxp, 0, 0x00010000);
  writeU16(maxp, 4, count);
  writeU16(maxp, 6, 4); // maxPoints
  writeU16(maxp, 8, 1); // maxContours

  // 9. name (minimal Windows English record: "LumaUnicode")
  const familyUtf16 = new Uint8Array(22);
  const familyName = 'LumaUnicode';
  for (let i = 0; i < familyName.length; i++) {
    writeU16(familyUtf16, i * 2, familyName.charCodeAt(i));
  }
  const name = new Uint8Array(18 + familyUtf16.length);
  writeU16(name, 0, 0); // format
  writeU16(name, 2, 1); // count
  writeU16(name, 4, 18); // stringOffset
  writeU16(name, 6, 3); // platformID (Windows)
  writeU16(name, 8, 1); // encodingID (Unicode BMP)
  writeU16(name, 10, 0x0409); // languageID (en-US)
  writeU16(name, 12, 1); // nameID (Font Family)
  writeU16(name, 14, familyUtf16.length);
  writeU16(name, 16, 0); // offset
  name.set(familyUtf16, 18);

  // 10. post (version 3.0, 32 bytes)
  const post = new Uint8Array(32);
  writeU32(post, 0, 0x00030000);
  writeU32(post, 12, 0); // isFixedPitch

  // Strictly sorted ASCII table tags per OpenType/TrueType spec
  const tables: Array<{ tag: string; data: Uint8Array }> = [
    { tag: 'OS/2', data: os2 },
    { tag: 'cmap', data: cmap },
    { tag: 'glyf', data: glyf },
    { tag: 'head', data: head },
    { tag: 'hhea', data: hhea },
    { tag: 'hmtx', data: hmtx },
    { tag: 'loca', data: loca },
    { tag: 'maxp', data: maxp },
    { tag: 'name', data: name },
    { tag: 'post', data: post },
  ];

  const headerSize = 12 + tables.length * 16;
  let totalSize = headerSize;
  const offsets: number[] = [];
  for (const t of tables) {
    offsets.push(totalSize);
    totalSize += pad4(t.data.length);
  }

  const out = new Uint8Array(totalSize);
  // Offset table
  writeU32(out, 0, 0x00010000); // sfntVersion (TrueType)
  writeU16(out, 4, tables.length);
  writeU16(out, 6, 128); // searchRange = 2^floor(log2(10)) * 16
  writeU16(out, 8, 3); // entrySelector = floor(log2(10))
  writeU16(out, 10, tables.length * 16 - 128); // rangeShift

  let headOffset = 0;
  for (let i = 0; i < tables.length; i++) {
    const { tag, data } = tables[i];
    const dirOff = 12 + i * 16;
    const tOff = offsets[i];
    if (tag === 'head') headOffset = tOff;
    for (let j = 0; j < 4; j++) out[dirOff + j] = tag.charCodeAt(j);
    writeU32(out, dirOff + 4, calcTableChecksum(data));
    writeU32(out, dirOff + 8, tOff);
    writeU32(out, dirOff + 12, data.length);
    out.set(data, tOff);
  }

  // Compute global checkSumAdjustment in `head`
  let totalSum = 0;
  for (let i = 0; i < out.length; i += 4) {
    totalSum = (totalSum + readU32(out, i)) >>> 0;
  }
  writeU32(out, headOffset + 8, (0xb1b0afba - totalSum) >>> 0);

  return out;
}
