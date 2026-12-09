// C2PA reader: official SDK first, local JUMBF scan as fallback.
// The SDK (WASM) is lazy-loaded from CDN so `next build` stays offline-safe.
import { emptyEngine } from './report.js';
import { scanForJumbf, sniffFormat, sniffMime } from './bytes.js';

const C2PA_VERSION = 'https://cdn.jsdelivr.net/npm/@contentauth/c2pa-web@0.5.5/+esm';
const WASM_SRC = 'https://cdn.jsdelivr.net/npm/@contentauth/c2pa-web@0.5.5/dist/resources/c2pa_bg.wasm';

let c2paPromise = null;
function loadC2pa() {
  if (!c2paPromise) {
    c2paPromise = import(/* webpackIgnore: true */ C2PA_VERSION)
      .then((m) => m.createC2pa({ wasmSrc: WASM_SRC }))
      .catch((err) => {
        c2paPromise = null;
        throw err;
      });
  }
  return c2paPromise;
}

// Never let the CDN/WASM load hang the pipeline: 12s cap, then fall back
// to the local JUMBF scan (offline-safe).
function withTimeout(promise, ms, label) {
  let timer;
  const cap = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, cap]).finally(() => clearTimeout(timer));
}

const AI_ACTIONS = [
  'created with ai',
  'ai-generated',
  'trainedalgorithmicmedia',
  'compositewithtrainedalgorithmicmedia',
];
const AI_GENERATORS = ['firefly', 'dall', 'gpt-image', 'midjourney', 'diffusion', 'imagen', 'gemini', 'flux', 'sora'];

function manifestFlags(manifest) {
  const text = JSON.stringify(manifest || {}).toLowerCase();
  return AI_ACTIONS.concat(AI_GENERATORS).some((k) => text.includes(k));
}

export async function runC2paReader(file, opts = {}) {
  const eng = emptyEngine('c2pa-reader', 'C2PA Content Credentials', 'c2pa-web 0.5.5 + jumb-scan v2');
  const t0 = performance.now();
  const timeoutMs = opts.timeoutMs ?? 12000;
  const buf = new Uint8Array(await file.arrayBuffer());
  const fmt = sniffFormat(buf, file.type);
  const mime = sniffMime(buf, file.type);
  const local = scanForJumbf(buf);

  try {
    const c2pa = await withTimeout(loadC2pa(), timeoutMs, 'C2PA WASM load');
    const reader = await withTimeout(
      c2pa.reader.fromBlob(mime, new Blob([buf.buffer], { type: mime })),
      timeoutMs,
      'C2PA manifest read',
    );
    const store = reader ? await reader.manifestStore() : null;
    if (reader) await reader.free();

    const manifests = store?.manifests || {};
    const labels = Object.keys(manifests);
    if (!labels.length) {
      eng.status = local.hasJumbf ? 'unverifiable-hint' : 'not-found';
      eng.details = local.hasJumbf
        ? [
            `Format: ${fmt} (${(buf.length / 1024).toFixed(1)} KB).`,
            `JUMBF markers present (${local.hits.join(', ')}) but no readable C2PA manifest — likely stripped or truncated.`,
          ]
        : [
            `Format: ${fmt} (${(buf.length / 1024).toFixed(1)} KB).`,
            'No C2PA Content Credentials manifest store found in this file.',
          ];
      eng.limitations = ['Social platforms and screenshots strip C2PA manifests on re-export. Absence proves nothing.'];
    } else {
      // @contentauth/c2pa-types uses snake_case (active_manifest, validation_status, validation_state).
      const activeLabel = store.active_manifest || store.activeManifestLabel || labels[0];
      const active = manifests[activeLabel] || manifests[labels[0]];
      const aiFlag = manifestFlags(active);
      eng.aiFlag = aiFlag;

      const validationList = store?.validation_status || store?.validationStatus || [];
      const validationState = String(store?.validation_state || '').toLowerCase();
      const validationErrors = validationList.filter((v) => {
        const code = (v?.code || '').toLowerCase();
        const expl = (v?.explanation || '').toLowerCase();
        return (
          code.includes('mismatch') ||
          code.includes('invalid') ||
          code.includes('untrusted') ||
          code.includes('revoked') ||
          code.includes('expired') ||
          code.includes('failed') ||
          code.includes('corrupt') ||
          expl.includes('fail') ||
          expl.includes('invalid') ||
          expl.includes('tamper')
        );
      });

      const generatorName =
        active?.claim_generator_info?.[0]?.name ||
        active?.claimGeneratorInfo?.[0]?.name ||
        active?.claim_generator ||
        'unknown';
      const issuer =
        active?.signature_info?.issuer ||
        active?.signatureInfo?.issuer ||
        active?.issuer ||
        'unknown';

      const isUntrustedOrTampered = validationState === 'invalid' || validationErrors.length > 0;
      if (isUntrustedOrTampered) {
        eng.status = 'tampered-or-untrusted';
        eng.score = 75;
        const errSummary = validationErrors.length
          ? validationErrors.map((e) => e.code || e.explanation).join('; ')
          : `validation_state=${store?.validation_state}`;
        eng.details = [
          `Active manifest: ${activeLabel}`,
          `Claim generator: ${generatorName}`,
          `Issuer: ${issuer}`,
          `Signature status: TAMPERED OR UNTRUSTED (${errSummary})`,
          `AI-generative signal in manifest: ${aiFlag ? 'YES' : 'no'}`,
        ];
        eng.limitations = ['Cryptographic signature validation failed. The content credentials may have been modified or tampered with.'];
      } else {
        eng.status = 'verified-signed';
        eng.score = aiFlag ? 95 : 5;
        eng.details = [
          `Active manifest: ${activeLabel}`,
          `Claim generator: ${generatorName}`,
          `Issuer: ${issuer}`,
          `Signature status: Valid cryptographic signature verified`,
          `AI-generative signal in manifest: ${aiFlag ? 'YES' : 'no'}`,
        ];
        eng.limitations = ['Trust depends on the signer chain shown above, not on this score alone.'];
      }
    }
  } catch (err) {
    eng.status = local.hasJumbf ? 'unverifiable-hint' : 'not-found';
    eng.details = [
      `Full C2PA WASM reader unavailable (${String(err?.message || err).slice(0, 120)}).`,
      local.hasJumbf
        ? `Local scan found JUMBF markers (${local.hits.join(', ')}) — manifest could not be cryptographically validated.`
        : `Local scan (${fmt}, ${(buf.length / 1024).toFixed(1)} KB) found no JUMBF/C2PA markers.`,
    ];
    eng.limitations = ['Offline fallback cannot validate cryptographic signatures.'];
  }
  eng.runtimeMs = Math.round(performance.now() - t0);
  return eng;
}
