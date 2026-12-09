// software-tags engine: container-aware metadata extraction + AI signature matching.
import { emptyEngine } from './report.js';
import { inspectImageBytes } from './bytes.js';
import { AI_SOFTWARE_SIGNATURES } from './signatures.js';

export async function runSoftwareTags(file) {
  const eng = emptyEngine('software-tags', 'AI Generator Fingerprints', 'parakh-sigdb v2');
  const t0 = performance.now();
  const buf = new Uint8Array(await file.arrayBuffer());
  const info = await inspectImageBytes(buf, file.type);
  const lowerText = info.text.toLowerCase();
  const hits = AI_SOFTWARE_SIGNATURES.filter((s) => lowerText.includes(s.tag));

  if (hits.length) {
    eng.status = 'flagged';
    eng.score = Math.min(65 + hits.length * 10, 95);
    eng.details = [
      `Format: ${info.format}. ${hits.length} AI fingerprint(s) matched in metadata.`,
      ...hits.map((h) => `${h.label} (${h.vendor})`),
    ];
  } else {
    const hasReadableMeta =
      Boolean(info.structure?.hasExif || info.structure?.hasXmp) ||
      info.text.trim().length > 0;

    const tagSummary = [];
    if (info.metadataTags.make || info.metadataTags.model) {
      tagSummary.push(`Camera: ${[info.metadataTags.make, info.metadataTags.model].filter(Boolean).join(' ')}`);
    }
    if (info.metadataTags.software) tagSummary.push(`Software: ${info.metadataTags.software}`);
    if (info.metadataTags.creatorTool) tagSummary.push(`CreatorTool: ${info.metadataTags.creatorTool}`);

    if (hasReadableMeta) {
      eng.status = 'clean';
      eng.score = 0;
      eng.details = [
        `Format: ${info.format}. Inspected readable EXIF/XMP/PNG text chunks — 0 AI generator fingerprints found.`,
        ...(tagSummary.length ? tagSummary : ['Metadata present, no generator software tags matched.']),
      ];
    } else {
      eng.status = 'no-metadata';
      eng.score = null;
      eng.details = [
        `Format: ${info.format}. No readable EXIF, XMP, or PNG text metadata present.`,
        'Metadata appears stripped or absent (common for web/social uploads or screenshots).',
      ];
    }
  }

  eng.limitations = ['Metadata is trivially stripped or forged. Absence is inconclusive; presence needs manifest cross-check.'];
  eng.runtimeMs = Math.round(performance.now() - t0);
  return eng;
}
