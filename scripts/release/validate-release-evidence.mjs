import { readFileSync } from 'node:fs';
import { pathToFileURL } from "node:url";

const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
const ref = v => typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v);
const label = v => typeof v === 'string' && !!v.trim();
const list = (v, pred) => Array.isArray(v) && v.length > 0 && v.every(pred);
const iso = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*Z$/.test(v) && Number.isFinite(Date.parse(v));

export function checkReceipt(r, {head, base, production} = {}) {
  const errors = [];
  const require = (ok, msg) => { if (!ok) errors.push(msg); };
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['receipt must be an object'];
  require(r.version === 1, 'unsupported receipt version');
  require(['head', 'base', 'production'].every(k => sha({head, base, production}[k])), 'supply live head, base and current production SHAs');
  require(r.head === head && r.base === base && r.rollback?.commit === production, 'receipt is stale or not tied to live head, base and production');
  const standard = r.standard;
  require(['improvement','replacement','new'].includes(standard?.kind) && ref(standard?.source) && iso(standard?.lockedAt)
    && label(standard?.criterion), 'lock and cite the baseline or standard before evaluation');
  const result = r.result;
  require(result?.status === 'pass' && ref(result?.evidence) && label(result?.observed) &&
    iso(result?.at) && Date.parse(result.at) > Date.parse(standard?.lockedAt), 'no passing outcome observed after the criteria were locked');
  if (standard?.kind === 'improvement') {
    require(label(standard.baseline) && label(result?.comparison), 'improvement needs the verified baseline and comparable before/after result');
  }
  require(list(r.mustPass, c => label(c?.check) && c?.status === 'pass' && ref(c?.evidence)), 'a must-pass check failed or is missing evidence');
  const surfaces = r.affectedClients;
  const checks = r.clientChecks;
  require(list(surfaces, c => ['web','chatgpt-iphone','chatgpt-web','native-ios','backend'].includes(c)) &&
    new Set(surfaces).size === surfaces.length, 'declare affected clients for the proposed release');
  if (Array.isArray(surfaces)) {
    for (const client of surfaces) {
      const matches = Array.isArray(checks) ? checks.filter(c => c?.client === client) : [];
      const c = matches[0];
      require(matches.length === 1 && c?.status === 'pass' && c.head === head && ref(c.evidence) &&
        (client !== 'chatgpt-iphone' || c.method === 'real-device-recording' || c.method === 'real-device-automation'), 'missing passing exact-head evidence for ' + client);
    }
  }
  const flags = r.risk;
  const keys = ['productionData','security','permissions','releaseControls','rollbackProcedure'];
  require(flags && keys.every(k => typeof flags[k] === 'boolean'), 'classify every risk explicitly');
  if (keys.some(k => flags?.[k] === true)) {
    const v = r.independentReview;
    require(label(r.builder) && label(v?.reviewer) && r.builder.trim().toLowerCase() !== v.reviewer.trim().toLowerCase() &&
      v.head === head && v.status === 'pass' && ref(v.evidence), 'high-risk release needs distinct, exact-head independent verification');
  }
  const rb = r.rollback;
  require(label(rb?.deployment) && rb?.eligible === true && rb?.compatible === true &&
    ref(rb?.baselineEvidence) && ref(rb?.procedureEvidence), 'no verified eligible, compatible rollback target and proven procedure');
  if (flags?.productionData || flags?.permissions || flags?.rollbackProcedure) {
    require(rb?.rehearsal?.isolated === true && rb.rehearsal.status === 'pass' && rb.rehearsal.head === head &&
      ref(rb.rehearsal.evidence), 'fresh isolated rollback rehearsal required');
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [path, head, base, production, ...extra] = process.argv.slice(2);
  try {
    if (!path || extra.length) throw new Error('usage: node validate-release-evidence.mjs RECEIPT HEAD BASE CURRENT_PRODUCTION');
    const errors = checkReceipt(JSON.parse(readFileSync(path, 'utf8')), {head, base, production});
    console.log(errors.length ? 'HOLD: ' + errors.join('; ') : 'PASS: receipt checks passed; verify linked evidence and release authority separately.');
    if (errors.length) process.exitCode = 1;
  } catch (error) {
    console.error('HOLD: ' + error.message);
    process.exitCode = 1;
  }
}
