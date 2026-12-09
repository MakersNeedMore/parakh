// Zero-dependency container-aware byte scanners and metadata extractors
// for JPEG, PNG, and WEBP. Works in both modern browsers and Node.js.

const JUMBF_SIGS = ['jumb', 'jumd', 'jums', 'c2pa', 'c2pa_manifest', 'cabx'];

export function sniffFormat(bytes, mime) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'JPEG';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'PNG';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'WEBP';
  if (mime?.includes('png')) return 'PNG';
  if (mime?.includes('jpeg') || mime?.includes('jpg')) return 'JPEG';
  if (mime?.includes('webp')) return 'WEBP';
  return mime || 'unknown';
}

export function sniffMime(bytes, fallbackMime) {
  const fmt = sniffFormat(bytes, fallbackMime);
  if (fmt === 'JPEG') return 'image/jpeg';
  if (fmt === 'PNG') return 'image/png';
  if (fmt === 'WEBP') return 'image/webp';
  return fallbackMime || 'application/octet-stream';
}

function readUint32BE(b, o) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readUint32LE(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readUint16BE(b, o) {
  return (b[o] << 8) | b[o + 1];
}

function bytesToTag(b, o, len = 4) {
  let s = '';
  for (let i = 0; i < len && o + i < b.length; i++) {
    s += String.fromCharCode(b[o + i]);
  }
  return s;
}

// Decompress zlib-wrapped deflate data (PNG zTXt / compressed iTXt).
async function inflateZlib(compressed) {
  if (!compressed || compressed.length < 2) return null;
  if (typeof DecompressionStream !== 'undefined') {
    for (const fmt of ['deflate', 'deflate-raw']) {
      try {
        const ds = new DecompressionStream(fmt);
        const writer = ds.writable.getWriter();
        const payload = fmt === 'deflate-raw' && compressed.length > 2 ? compressed.subarray(2) : compressed;
        writer.write(payload);
        writer.close();
        const out = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(out);
      } catch {
        // try next format
      }
    }
  }
  return null;
}

// Extract printable ASCII/UTF-8 and UTF-16LE/BE runs from arbitrary metadata bytes.
export function decodePrintableRuns(bytes, maxOut = 200000) {
  if (!bytes || !bytes.length) return '';
  const chunks = [];
  let total = 0;

  // 1. UTF-8 / Latin1 printable runs
  let utf8 = '';
  try {
    utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    utf8 = new TextDecoder('latin1').decode(bytes);
  }
  const runs = utf8.split(/[^\x20-\x7E\t\n\r\u00A0-\uFFFF]+/).filter((s) => s.length >= 4);
  for (const r of runs) {
    const piece = r.length > 8192 ? r.slice(0, 8192) : r;
    chunks.push(piece);
    total += piece.length + 1;
    if (total >= maxOut) break;
  }

  // 2. UTF-16LE runs (common in Windows/EXIF XPComment, UserComment)
  if (total < maxOut && bytes.length >= 8) {
    let leRun = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const lo = bytes[i];
      const hi = bytes[i + 1];
      if (hi === 0 && lo >= 0x20 && lo <= 0x7e) {
        leRun += String.fromCharCode(lo);
      } else {
        if (leRun.length >= 5) {
          chunks.push(leRun);
          total += leRun.length + 1;
        }
        leRun = '';
      }
      if (total >= maxOut) break;
    }
    if (leRun.length >= 5 && total < maxOut) chunks.push(leRun);
  }

  return chunks.join('\n').slice(0, maxOut);
}

// Walk JPEG markers cleanly without mistaking entropy bytes for markers.
export function parseJpegStructure(bytes) {
  const result = {
    validHeader: bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    hasEoi: false,
    truncated: false,
    trailingBytes: 0,
    sosCount: 0,
    width: null,
    height: null,
    hasExif: false,
    hasXmp: false,
    hasIcc: false,
    hasJumbf: false,
    jumbfHits: [],
    metadataChunks: [],
    errors: [],
  };
  if (!result.validHeader) {
    result.errors.push('Missing JPEG SOI (FFD8) header.');
    return result;
  }

  let pos = 2;
  const len = bytes.length;
  while (pos < len) {
    // Skip any fill 0xFF bytes
    while (pos < len && bytes[pos] !== 0xff) pos++;
    while (pos < len && bytes[pos] === 0xff) pos++;
    if (pos >= len) {
      result.truncated = true;
      result.errors.push('Unexpected end of JPEG stream before EOI.');
      break;
    }
    const marker = bytes[pos++];
    if (marker === 0x00) continue; // stuffed 0xFF
    if (marker === 0xd9) {
      result.hasEoi = true;
      result.trailingBytes = len - pos;
      break;
    }
    if (marker >= 0xd0 && marker <= 0xd8) continue; // RSTn / SOI

    if (pos + 2 > len) {
      result.truncated = true;
      result.errors.push(`Truncated JPEG segment 0xFF${marker.toString(16).toUpperCase()}.`);
      break;
    }
    const segLen = readUint16BE(bytes, pos);
    if (segLen < 2 || pos + segLen > len) {
      result.truncated = true;
      result.errors.push(`Invalid or truncated length (${segLen}) in marker 0xFF${marker.toString(16).toUpperCase()}.`);
      break;
    }
    const payload = bytes.subarray(pos + 2, pos + segLen);

    // SOF0..SOF2 dimensions
    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && payload.length >= 5) {
      result.height = readUint16BE(payload, 1);
      result.width = readUint16BE(payload, 3);
    }

    // APP1..APP15 and COM metadata segments
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      const head = bytesToTag(payload, 0, Math.min(32, payload.length));
      if (head.startsWith('Exif\0')) result.hasExif = true;
      if (head.includes('http://ns.adobe.com/xap/') || head.includes('XMP')) result.hasXmp = true;
      if (head.startsWith('ICC_PROFILE')) result.hasIcc = true;
      if (marker === 0xeb || head.includes('JP') || head.includes('c2pa') || head.includes('jumb')) {
        const lower = decodePrintableRuns(payload.subarray(0, Math.min(payload.length, 4096))).toLowerCase();
        const hits = JUMBF_SIGS.filter((s) => lower.includes(s));
        if (hits.length) {
          result.hasJumbf = true;
          for (const h of hits) if (!result.jumbfHits.includes(h)) result.jumbfHits.push(h);
        }
      }
      result.metadataChunks.push({ marker: `0xFF${marker.toString(16).toUpperCase()}`, data: payload });
    }

    pos += segLen;

    // After SOS (0xFFDA), scan entropy-coded data until the next unstuffed marker
    if (marker === 0xda) {
      result.sosCount++;
      while (pos < len - 1) {
        if (bytes[pos] === 0xff) {
          const next = bytes[pos + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
            pos += next === 0xff ? 1 : 2;
            continue;
          }
          break;
        }
        pos++;
      }
    }
  }

  if (!result.hasEoi && !result.truncated) {
    result.truncated = true;
    result.errors.push('Missing JPEG EOI (FFD9) trailer.');
  }
  return result;
}

// Walk PNG chunks cleanly and decompress zTXt / compressed iTXt chunks.
export async function parsePngStructure(bytes) {
  const result = {
    validHeader:
      bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a,
    ihdrFirst: false,
    hasIdat: false,
    hasIend: false,
    truncated: false,
    trailingBytes: 0,
    chunkCount: 0,
    width: null,
    height: null,
    hasExif: false,
    hasXmp: false,
    hasIcc: false,
    hasJumbf: false,
    jumbfHits: [],
    textEntries: [],
    errors: [],
  };
  if (!result.validHeader) {
    result.errors.push('Missing 8-byte PNG signature.');
    return result;
  }

  let pos = 8;
  const len = bytes.length;
  while (pos + 12 <= len) {
    const chunkLen = readUint32BE(bytes, pos);
    const type = bytesToTag(bytes, pos + 4, 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > len) {
      result.truncated = true;
      result.errors.push(`Truncated PNG chunk '${type}' (declared ${chunkLen} bytes).`);
      break;
    }
    const data = bytes.subarray(dataStart, dataEnd);
    if (result.chunkCount === 0) result.ihdrFirst = type === 'IHDR';
    result.chunkCount++;

    if (type === 'IHDR' && chunkLen >= 8) {
      result.width = readUint32BE(data, 0);
      result.height = readUint32BE(data, 4);
    } else if (type === 'IDAT') {
      result.hasIdat = true;
    } else if (type === 'eXIf') {
      result.hasExif = true;
      result.textEntries.push({ keyword: 'eXIf', text: decodePrintableRuns(data) });
    } else if (type === 'iCCP') {
      result.hasIcc = true;
    } else if (type === 'caBX') {
      result.hasJumbf = true;
      if (!result.jumbfHits.includes('cabx')) result.jumbfHits.push('cabx');
      result.textEntries.push({ keyword: 'caBX', text: decodePrintableRuns(data) });
    } else if (type === 'tEXt') {
      const nul = data.indexOf(0);
      const kw = nul >= 0 ? new TextDecoder('latin1').decode(data.subarray(0, nul)) : 'tEXt';
      const val = nul >= 0 ? new TextDecoder('latin1').decode(data.subarray(nul + 1)) : new TextDecoder('latin1').decode(data);
      if (kw.toLowerCase().includes('xmp')) result.hasXmp = true;
      result.textEntries.push({ keyword: kw, text: val });
    } else if (type === 'zTXt') {
      const nul = data.indexOf(0);
      if (nul >= 0 && nul + 2 < data.length) {
        const kw = new TextDecoder('latin1').decode(data.subarray(0, nul));
        const inflated = await inflateZlib(data.subarray(nul + 2));
        if (inflated) {
          const val = new TextDecoder('utf-8', { fatal: false }).decode(inflated);
          if (kw.toLowerCase().includes('xmp') || val.includes('<x:xmpmeta')) result.hasXmp = true;
          result.textEntries.push({ keyword: kw, text: val });
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = data.indexOf(0);
      if (nul1 >= 0 && nul1 + 3 <= data.length) {
        const kw = new TextDecoder('utf-8', { fatal: false }).decode(data.subarray(0, nul1));
        const compFlag = data[nul1 + 1];
        // skip compression method (1 byte), language tag (nul-terminated), translated keyword (nul-terminated)
        let p = nul1 + 3;
        const nul2 = data.indexOf(0, p);
        p = nul2 >= 0 ? nul2 + 1 : data.length;
        const nul3 = data.indexOf(0, p);
        p = nul3 >= 0 ? nul3 + 1 : data.length;
        const rawText = data.subarray(p);
        let val = '';
        if (compFlag === 1) {
          const inflated = await inflateZlib(rawText);
          if (inflated) val = new TextDecoder('utf-8', { fatal: false }).decode(inflated);
        } else {
          val = new TextDecoder('utf-8', { fatal: false }).decode(rawText);
        }
        if (kw.toLowerCase().includes('xmp') || val.includes('<x:xmpmeta')) result.hasXmp = true;
        if (val) result.textEntries.push({ keyword: kw, text: val });
      }
    } else if (type === 'IEND') {
      result.hasIend = true;
      result.trailingBytes = len - (dataEnd + 4);
      break;
    }

    pos = dataEnd + 4;
  }

  if (!result.ihdrFirst) result.errors.push('IHDR is not the first PNG chunk.');
  if (!result.hasIdat) result.errors.push('Missing PNG IDAT image data chunk.');
  if (!result.hasIend && !result.truncated) {
    result.truncated = true;
    result.errors.push('Missing PNG IEND terminator chunk.');
  }
  return result;
}

// Walk WEBP RIFF chunks cleanly.
export function parseWebpStructure(bytes) {
  const result = {
    validHeader:
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50,
    riffDeclaredSize: 0,
    truncated: false,
    trailingBytes: 0,
    hasImageChunk: false,
    hasExif: false,
    hasXmp: false,
    hasIcc: false,
    hasJumbf: false,
    jumbfHits: [],
    metadataChunks: [],
    errors: [],
  };
  if (!result.validHeader) {
    result.errors.push('Missing RIFF/WEBP header.');
    return result;
  }

  result.riffDeclaredSize = readUint32LE(bytes, 4) + 8;
  if (result.riffDeclaredSize > bytes.length) {
    result.truncated = true;
    result.errors.push(`WEBP truncated: RIFF declares ${result.riffDeclaredSize} bytes, got ${bytes.length}.`);
  } else if (bytes.length > result.riffDeclaredSize) {
    result.trailingBytes = bytes.length - result.riffDeclaredSize;
  }

  const limit = Math.min(bytes.length, result.riffDeclaredSize);
  let pos = 12;
  while (pos + 8 <= limit) {
    const tag = bytesToTag(bytes, pos, 4);
    const size = readUint32LE(bytes, pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > limit) {
      result.truncated = true;
      result.errors.push(`Truncated WEBP chunk '${tag}'.`);
      break;
    }
    const data = bytes.subarray(dataStart, dataEnd);
    if (tag === 'VP8 ' || tag === 'VP8L' || tag === 'VP8X') result.hasImageChunk = true;
    if (tag === 'EXIF') {
      result.hasExif = true;
      result.metadataChunks.push({ marker: 'EXIF', data });
    } else if (tag === 'XMP ') {
      result.hasXmp = true;
      result.metadataChunks.push({ marker: 'XMP', data });
    } else if (tag === 'ICCP') {
      result.hasIcc = true;
    } else if (tag === 'C2PA' || tag === 'JUMB') {
      result.hasJumbf = true;
      result.jumbfHits.push(tag.toLowerCase());
      result.metadataChunks.push({ marker: tag, data });
    }
    pos = dataEnd + (size % 2); // RIFF chunks are padded to even byte boundaries
  }
  if (!result.hasImageChunk) result.errors.push('No VP8/VP8L/VP8X image chunk found in WEBP.');
  return result;
}

function extractCommonTag(text, regex) {
  const m = regex.exec(text);
  return m && m[1] ? m[1].trim().slice(0, 80) : null;
}

// Unified metadata + structural inspection for C2PA, software-tags, and container-check.
export async function inspectImageBytes(bytes, mime) {
  const format = sniffFormat(bytes, mime);
  let structure = null;
  const textParts = [];

  if (format === 'JPEG') {
    structure = parseJpegStructure(bytes);
    for (const c of structure.metadataChunks) {
      textParts.push(decodePrintableRuns(c.data));
    }
  } else if (format === 'PNG') {
    structure = await parsePngStructure(bytes);
    for (const e of structure.textEntries) {
      textParts.push(`${e.keyword}: ${e.text}`);
    }
  } else if (format === 'WEBP') {
    structure = parseWebpStructure(bytes);
    for (const c of structure.metadataChunks) {
      textParts.push(decodePrintableRuns(c.data));
    }
  } else {
    textParts.push(decodePrintableRuns(bytes.subarray(0, Math.min(bytes.length, 2 * 1024 * 1024))));
  }

  const combinedText = textParts.join('\n').slice(0, 300000);
  const creatorTool = extractCommonTag(combinedText, /<xmp:CreatorTool>([^<]+)<\/xmp:CreatorTool>/i)
    || extractCommonTag(combinedText, /CreatorTool["']?\s*[:=]\s*["']?([^\n\r<"']+)/i);
  const software = extractCommonTag(combinedText, /(?:Software|ProcessingSoftware)["']?\s*[:=]\s*["']?([^\n\r<"']+)/i)
    || extractCommonTag(combinedText, /<tiff:Software>([^<]+)<\/tiff:Software>/i);
  const make = extractCommonTag(combinedText, /<tiff:Make>([^<]+)<\/tiff:Make>/i);
  const model = extractCommonTag(combinedText, /<tiff:Model>([^<]+)<\/tiff:Model>/i);

  return {
    format,
    mime: sniffMime(bytes, mime),
    structure,
    text: combinedText,
    metadataTags: { creatorTool, software, make, model },
  };
}

// Backward-compatible exports used by existing modules/tests.
export function scanForJumbf(bytes, maxScan = 8 * 1024 * 1024) {
  const fmt = sniffFormat(bytes);
  if (fmt === 'JPEG') {
    const s = parseJpegStructure(bytes);
    return { scannedBytes: bytes.length, hits: s.jumbfHits, hasJumbf: s.hasJumbf };
  }
  if (fmt === 'WEBP') {
    const s = parseWebpStructure(bytes);
    return { scannedBytes: bytes.length, hits: s.jumbfHits, hasJumbf: s.hasJumbf };
  }
  const n = Math.min(bytes.length, maxScan);
  let ascii = '';
  try {
    ascii = new TextDecoder('latin1').decode(bytes.subarray(0, n)).toLowerCase();
  } catch { ascii = ''; }
  const hits = JUMBF_SIGS.filter((s) => ascii.includes(s));
  return { scannedBytes: n, hits, hasJumbf: hits.length > 0 };
}

export function extractTextChunks(bytes, maxScan = 2 * 1024 * 1024) {
  const fmt = sniffFormat(bytes);
  if (fmt === 'JPEG') {
    const s = parseJpegStructure(bytes);
    return s.metadataChunks.map((c) => decodePrintableRuns(c.data)).join('\n').slice(0, 200000);
  }
  if (fmt === 'WEBP') {
    const s = parseWebpStructure(bytes);
    return s.metadataChunks.map((c) => decodePrintableRuns(c.data)).join('\n').slice(0, 200000);
  }
  const n = Math.min(bytes.length, maxScan);
  return decodePrintableRuns(bytes.subarray(0, n), 200000);
}
