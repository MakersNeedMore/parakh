// container-check: deterministic binary structure & integrity verification.
import { emptyEngine } from './report.js';
import { inspectImageBytes } from './bytes.js';

export async function runContainerCheck(file) {
  const eng = emptyEngine('container-check', 'Container Integrity', 'parakh-container v2');
  const t0 = performance.now();
  const buf = new Uint8Array(await file.arrayBuffer());
  const info = await inspectImageBytes(buf, file.type);
  const fmt = info.format;
  const st = info.structure;

  const dims = st?.width && st?.height ? ` · ${st.width}x${st.height}` : '';
  const details = [`Format: ${fmt}${dims} · Size: ${(buf.length / 1024).toFixed(1)} KB.`];
  let anomalyScore = 0;

  if (!st || !st.validHeader) {
    anomalyScore += 55;
    details.push(`Invalid or unrecognized ${fmt} container header.`);
    eng.status = 'anomalous';
    eng.score = Math.min(100, anomalyScore);
    eng.details = details;
    eng.limitations = ['Structure hints only. Never decide real-vs-fake from containers alone.'];
    eng.runtimeMs = Math.round(performance.now() - t0);
    return eng;
  }

  if (st.truncated) {
    anomalyScore += 35;
    details.push(st.errors?.[0] || 'Container stream is truncated or missing its end marker.');
  } else {
    details.push('Container header and end-of-stream marker are intact.');
  }

  if (st.trailingBytes > 0) {
    anomalyScore += 20;
    details.push(`Detected ${st.trailingBytes} unexpected trailing byte(s) after end-of-image marker.`);
  }

  if (fmt === 'JPEG') {
    if (st.sosCount > 1) {
      anomalyScore += 15;
      details.push(`Multiple SOS scan segments (${st.sosCount}) — consistent with progressive encoding or edit-save cycle.`);
    } else if (st.sosCount === 1) {
      details.push('Single SOS scan segment — baseline single-pass JPEG stream.');
    }
  } else if (fmt === 'PNG') {
    details.push(`PNG chunks parsed: ${st.chunkCount} (IHDR=${st.ihdrFirst ? 'ok' : 'invalid'}, IDAT=${st.hasIdat ? 'ok' : 'missing'}, IEND=${st.hasIend ? 'ok' : 'missing'}).`);
    if (!st.ihdrFirst || !st.hasIdat) anomalyScore += 30;
  } else if (fmt === 'WEBP') {
    details.push(`RIFF declared size: ${st.riffDeclaredSize} bytes (actual: ${buf.length} bytes).`);
    if (!st.hasImageChunk) anomalyScore += 30;
  }

  const metaFlags = [];
  if (st.hasExif) metaFlags.push('EXIF');
  if (st.hasXmp) metaFlags.push('XMP');
  if (st.hasIcc) metaFlags.push('ICC');
  if (metaFlags.length) {
    details.push(`Embedded metadata blocks: ${metaFlags.join(', ')}.`);
  } else {
    anomalyScore += 10;
    details.push('No EXIF, XMP, or ICC metadata blocks found (consistent with stripped/re-exported media).');
  }

  eng.score = Math.min(100, anomalyScore);
  eng.status = eng.score >= 30 ? 'anomalous' : 'intact';
  eng.details = details;
  eng.limitations = ['Structural integrity score (0 = intact single-pass container, higher = truncation, trailing data, or re-encoding hints).'];
  eng.runtimeMs = Math.round(performance.now() - t0);
  return eng;
}
