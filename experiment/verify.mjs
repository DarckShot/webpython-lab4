import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze, inventory, sameHashes, semanticHashes } from './analysis.mjs';
import { readJson } from './common.mjs';

const [command = 'verify', first, second] = process.argv.slice(2);
const latest = () => readFileSync('runs/latest.txt', 'utf8').trim();
function runPath(id) {
  assert.match(id, /^campaign-[a-f0-9-]{36}$/);
  return join('runs', id);
}
function verified(id) {
  const root = runPath(id);
  const manifest = readJson(join(root, 'manifest.json'));
  assert.equal(manifest.status, 'completed');
  assert.equal(inventory(root), readFileSync(join(root, 'SHA256SUMS'), 'utf8'), 'Artifact inventory differs');
  assert.equal(manifest.id, id);
  sameHashes(manifest.canonicalHashes, semanticHashes(root));
  const output = mkdtempSync(join(tmpdir(), 'xapi-verify-'));
  try {
    const computed = analyze(root, output);
    sameHashes(manifest.canonicalHashes, semanticHashes(output));
    assert.deepEqual(computed.checks, readJson(join(root, 'checks.json')));
    assert.equal(
      manifest.decision,
      computed.checks.canInterpret ? computed.summary.inference : 'instrument_checks_failed',
    );
    assert.ok(computed.checks.canInterpret, 'Instrument checks failed');
    return { manifest, ...computed };
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

const id = first ?? latest();
switch (command) {
  case 'verify': {
    const result = verified(id);
    if (process.env.REFERENCE) {
      const reference = readJson(join('fixtures', process.env.REFERENCE));
      assert.equal(result.manifest.configHash, reference.configHash);
      sameHashes(result.manifest.canonicalHashes, reference.canonicalHashes);
    }
    console.log(id + ': integrity, offline reproduction and instrument checks passed');
    break;
  }
  case 'analyze': {
    const root = runPath(id);
    const output = join('runs', 'analysis-' + id);
    console.log(JSON.stringify(analyze(root, output).summary, null, 2));
    console.log(output);
    break;
  }
  case 'compare': {
    const a = verified(id);
    const b = verified(second ?? latest());
    assert.notEqual(a.manifest.id, b.manifest.id, 'Provide two distinct campaigns');
    assert.equal(a.manifest.configHash, b.manifest.configHash);
    assert.equal(a.manifest.decision, b.manifest.decision);
    sameHashes(a.manifest.canonicalHashes, b.manifest.canonicalHashes);
    console.log(
      a.manifest.id + ' == ' + b.manifest.id + ': seven canonical files and hypothesis decision agree',
    );
    break;
  }
  default:
    throw new Error('Unknown command ' + command);
}
