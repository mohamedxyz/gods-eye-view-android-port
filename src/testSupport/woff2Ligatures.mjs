import { brotliDecompressSync } from 'node:zlib';

// The table tags a WOFF2 directory names by number (WOFF2, section 4.1).
const KNOWN_TAGS =
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill';

/** The named tables of a WOFF2 file, decompressed. */
function woff2Tables(file, wanted) {
  if (file.toString('latin1', 0, 4) !== 'wOF2')
    throw new Error('not a WOFF2 file');
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (;;) {
      const byte = file[at++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
  };
  const tables = [];
  let offset = 0;
  for (let i = 0; i < file.readUInt16BE(12); i += 1) {
    const flags = file[at++];
    let tag = KNOWN_TAGS.slice((flags & 0x3f) * 5, (flags & 0x3f) * 5 + 4);
    if ((flags & 0x3f) === 0x3f) {
      tag = file.toString('latin1', at, at + 4);
      at += 4;
    }
    const version = flags >> 6;
    const length = base128();
    // glyf and loca are transformed at version 0, any other table above it.
    const transformed = /^(glyf|loca)$/.test(tag) ? version !== 3 : version > 0;
    const stored = transformed ? base128() : length;
    tables.push({ tag, offset, stored });
    offset += stored;
  }
  const data = brotliDecompressSync(
    file.subarray(at, at + file.readUInt32BE(20)),
  );
  return wanted.map((tag) => {
    const table = tables.find((entry) => entry.tag === tag);
    if (!table) throw new Error(`the font has no ${tag} table`);
    return data.subarray(table.offset, table.offset + table.stored);
  });
}

/** Glyph id → character, from the font's Unicode character map. */
function characters(cmap) {
  const byGlyph = new Map();
  for (let i = 0; i < cmap.readUInt16BE(2); i += 1) {
    const at = cmap.readUInt32BE(4 + i * 8 + 4);
    const format = cmap.readUInt16BE(at);
    if (format === 12) {
      for (let g = 0; g < cmap.readUInt32BE(at + 12); g += 1) {
        const group = at + 16 + g * 12;
        const start = cmap.readUInt32BE(group);
        const end = cmap.readUInt32BE(group + 4);
        for (let code = start; code <= end; code += 1)
          byGlyph.set(
            cmap.readUInt32BE(group + 8) + code - start,
            String.fromCodePoint(code),
          );
      }
    } else if (format === 4) {
      const size = cmap.readUInt16BE(at + 6);
      const ends = at + 14;
      const starts = ends + size + 2;
      for (let s = 0; s < size; s += 2) {
        const start = cmap.readUInt16BE(starts + s);
        const end = cmap.readUInt16BE(ends + s);
        const delta = cmap.readUInt16BE(starts + size + s);
        const rangeAt = starts + size * 2 + s;
        const range = cmap.readUInt16BE(rangeAt);
        for (let code = start; code <= end && code < 0xffff; code += 1) {
          let glyph = code;
          if (range) {
            glyph = cmap.readUInt16BE(rangeAt + range + (code - start) * 2);
            if (!glyph) continue;
          }
          byGlyph.set((glyph + delta) & 0xffff, String.fromCharCode(code));
        }
      }
    }
  }
  return byGlyph;
}

/** The glyph ids of a coverage table, in its order. */
function coverage(gsub, at) {
  const glyphs = [];
  const count = gsub.readUInt16BE(at + 2);
  for (let i = 0; i < count; i += 1) {
    if (gsub.readUInt16BE(at) === 1)
      glyphs.push(gsub.readUInt16BE(at + 4 + i * 2));
    else {
      const range = at + 4 + i * 6;
      for (
        let glyph = gsub.readUInt16BE(range);
        glyph <= gsub.readUInt16BE(range + 2);
        glyph += 1
      )
        glyphs.push(glyph);
    }
  }
  return glyphs;
}

/**
 * Every word a WOFF2 font replaces with one glyph: what an icon font draws.
 * @param {Buffer} file
 * @returns {Set<string>}
 */
export function woff2Ligatures(file) {
  const [cmap, gsub] = woff2Tables(file, ['cmap', 'GSUB']);
  const byGlyph = characters(cmap);
  const words = new Set();
  const lookups = gsub.readUInt16BE(8);
  for (let l = 0; l < gsub.readUInt16BE(lookups); l += 1) {
    const lookup = lookups + gsub.readUInt16BE(lookups + 2 + l * 2);
    for (let s = 0; s < gsub.readUInt16BE(lookup + 4); s += 1) {
      let type = gsub.readUInt16BE(lookup);
      let table = lookup + gsub.readUInt16BE(lookup + 6 + s * 2);
      if (type === 7) {
        type = gsub.readUInt16BE(table + 2);
        table += gsub.readUInt32BE(table + 4);
      }
      if (type !== 4) continue;
      const firsts = coverage(gsub, table + gsub.readUInt16BE(table + 2));
      firsts.forEach((first, index) => {
        const set = table + gsub.readUInt16BE(table + 6 + index * 2);
        for (let i = 0; i < gsub.readUInt16BE(set); i += 1) {
          const ligature = set + gsub.readUInt16BE(set + 2 + i * 2);
          const rest = gsub.readUInt16BE(ligature + 2) - 1;
          let word = byGlyph.get(first) ?? '�';
          for (let c = 0; c < rest; c += 1)
            word += byGlyph.get(gsub.readUInt16BE(ligature + 4 + c * 2)) ?? '�';
          words.add(word);
        }
      });
    }
  }
  return words;
}
