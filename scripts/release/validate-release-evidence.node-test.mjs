import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const production = 'c'.repeat(40);
const evidence = 'https://example.invalid/synthetic-evidence';
const web = {client:'web', head, status:'pass', evidence};
const phone = {client:'chatgpt-iphone', head, status:'pass', evidence, method:'real-device-recording'};
const sample = {
  version:1, head, base,
  standard:{kind:'improvement', source:evidence, lockedAt:'2026-11-28T14:00:00Z', criterion:'At least 1 second faster at the same workload', baseline:'3 seconds'},
  result:{status:'pass', evidence, observed:'1 second', comparison:'3 seconds before, 1 second after', at:'2026-11-28T15:00:00Z'},
  mustPass:[{check:'Accuracy unchanged', status:'pass', evidence}],
  affectedClients:['web','chatgpt-iphone'], clientChecks:[web,phone],
  risk:{productionData:false, security:false, permissions:false, releaseControls:false, rollbackProcedure:false},
  rollback:{commit:production, deployment:'synthetic-deployment', eligible:true, compatible:true, baselineEvidence:evidence, procedureEvidence:evidence},
};
const dir = mkdtempSync(join(tmpdir(), 'socius-release-receipt-'));
const input = join(dir, 'receipt.json');
const runner = fileURLToPath(new URL('./validate-release-evidence.mjs', import.meta.url));
const cases = [
  ['complete release receipt', () => {}, 0, /PASS/],
  ['missing iPhone result', r => r.clientChecks.pop(), 1, /chatgpt-iphone/],
  ['browser emulation cannot prove iPhone', r => r.clientChecks[1].method='browser-emulation', 1, /chatgpt-iphone/],
  ['stale base', r => r.base='d'.repeat(40), 1, /stale/],
  ['stale rollback target', r => r.rollback.commit='d'.repeat(40), 1, /stale/],
  ['missing rollback compatibility', r => delete r.rollback.compatible, 1, /compatible rollback/],
  ['missing baseline', r => delete r.standard.baseline, 1, /verified baseline/],
  ['must-pass failure', r => r.mustPass[0].status='fail', 1, /must-pass check/],
  ['criteria chosen after evaluation', r => r.standard.lockedAt='2026-11-28T16:00:00Z', 1, /criteria were locked/],
  ['high-risk builder cannot verify own work', r => {
    r.risk.security=true; r.builder='builder'; r.independentReview={reviewer:' Builder ', head, status:'pass', evidence};
  }, 1, /independent verification/],
  ['data change needs an isolated rehearsal', r => {
    r.risk.productionData=true; r.builder='builder'; r.independentReview={reviewer:'reviewer', head, status:'pass', evidence};
  }, 1, /rollback rehearsal/],
  ['isolated and verified high-risk case', r => {
    r.risk.permissions=true; r.builder='builder'; r.independentReview={reviewer:'reviewer', head, status:'pass', evidence};
    r.rollback.rehearsal={head,status:'pass',isolated:true,evidence};
  }, 0, /PASS/],
];
for (const [name, mutate, expected, pattern] of cases) {
  test(name, () => {
    const receipt = structuredClone(sample);
    mutate(receipt);
    writeFileSync(input, JSON.stringify(receipt));
    const outcome = spawnSync(process.execPath, [runner,input,head,base,production],{encoding:'utf8'});
    assert.equal(outcome.status, expected, outcome.stderr || outcome.stdout);
    assert.match(outcome.stdout, pattern);
  });
}
test('unreadable receipt holds', () => {
  const outcome = spawnSync(process.execPath, [runner,join(dir,'missing'),head,base,production],{encoding:'utf8'});
  assert.equal(outcome.status, 1);
  assert.match(outcome.stderr, /HOLD/);
});
