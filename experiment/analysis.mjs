import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BADGE, HOME, QUIZ, VERBS } from '@lab4/protocol';
import { canonical, hash, readJson, readLines, writeCsv, writeJson, writeLines } from './common.mjs';
import { generateBlock, makeSessions, schedule, sourceRows } from './scenarios.mjs';
import { predict, score } from './classify.mjs';
import { binomialUpper, bootstrapMean, describe, quantile, trend } from './statistics.mjs';
import { drawCharts } from './charts.mjs';
import { verifyDelivery } from './delivery.mjs';

export const canonicalFiles = [
  'schedule.json',
  'input.jsonl',
  'gold.jsonl',
  'statements.jsonl',
  'predictions.csv',
  'block_metrics.csv',
  'summary.json',
];

function validateSnapshot(rows, input) {
  const expected = new Map(input.filter((row) => row.attemptsPlanned > 0).map((row) => [row.id, row]));
  const seen = new Set();
  for (const { sequence, statement } of rows) {
    const event = expected.get(statement.id);
    assert.ok(event && !seen.has(statement.id), 'Unexpected or duplicate statement ' + statement.id);
    seen.add(statement.id);
    const isAnswer = event.action === 'answer';
    const context = { registration: event.registration };
    if (isAnswer) context.contextActivities = { parent: [{ id: QUIZ }] };
    const expectedStatement = {
      id: event.id,
      actor: { objectType: 'Agent', account: { homePage: HOME, name: event.actor } },
      verb: { id: VERBS[event.action] },
      object: {
        objectType: 'Activity',
        id: isAnswer ? QUIZ + '/' + event.question : event.action === 'badge' ? BADGE : QUIZ,
      },
      timestamp: event.timestamp,
      context,
    };
    if (isAnswer) expectedStatement.result = { response: event.response };
    if (event.action === 'finish') expectedStatement.result = { completion: true };
    assert.deepEqual(statement, expectedStatement);
    assert.equal(sequence, event.sequence);
  }
  return expected.size - seen.size;
}

export function scoreSnapshot(dir, modes, cfg) {
  const input = readLines(join(dir, 'input.jsonl'));
  const gold = readLines(join(dir, 'gold.jsonl'));
  const rows = readLines(join(dir, 'statements.jsonl'));
  const missing = validateSnapshot(rows, input);
  const requests = readLines(join(dir, 'http.jsonl'));
  verifyDelivery(input, rows, requests);
  const ids = [...new Set(input.map((event) => event.registration))];
  assert.equal(ids.length, gold.length);
  assert.deepEqual([...ids].sort(), gold.map((row) => row.registration).sort());
  const predictions = {};
  const metrics = {};
  for (const mode of modes) {
    const classifier = mode === 'B' ? 'B' : 'A';
    const trace =
      classifier === 'A'
        ? rows.filter((row) => [VERBS.start, VERBS.finish].includes(row.statement.verb.id))
        : rows;
    predictions[mode] = predict(ids, trace, classifier, cfg.baselineStep);
    metrics[mode] = score(gold, predictions[mode]);
  }
  return { input, gold, rows, missing, requests, predictions, metrics };
}

function readCalibration(root, cfg, plan, fixtures) {
  const sessions = makeSessions(fixtures, 'calibration', cfg);
  const expectedSource = sourceRows(sessions);
  const calibration = scoreSnapshot(join(root, 'blocks', 'calibration'), ['A', 'B'], cfg);
  const calibrationDetails = readJson(join(root, 'blocks', 'calibration', 'checks.json'));
  assert.deepEqual({ input: calibration.input, gold: calibration.gold }, expectedSource);
  assert.deepEqual(
    calibrationDetails.cases,
    sessions.map(({ name, registration, expectedA, expectedB }) => ({
      name,
      registration,
      expectedA,
      expectedB,
    })),
  );
  const { requests } = calibration;
  const plannedRepeat = requests.find((row) => row.reason === 'planned-duplicate');
  assert.ok(plannedRepeat?.expected && plannedRepeat.outcome === 'duplicate');
  for (const reason of ['conflict', 'invalid']) {
    assert.ok(requests.some((row) => row.reason === reason && row.id === plannedRepeat.id && row.expected));
  }
  assert.equal(calibration.missing, 0);
  const examples = calibrationDetails.cases.map(({ name, registration, expectedA, expectedB }) => {
    const gold = calibration.gold.find((row) => row.registration === registration);
    const a = calibration.predictions.A.find((row) => row.registration === registration)?.step;
    const b = calibration.predictions.B.find((row) => row.registration === registration)?.step;
    assert.ok(gold && a === expectedA && b === expectedB, 'Calibration failed: ' + name);
    return { name, gold: gold.lastAnswered, a, b };
  });
  assert.equal(calibrationDetails.duplicate, true);
  assert.equal(calibrationDetails.conflict, true);
  assert.equal(calibrationDetails.invalid, true);
  const expected = scoreSnapshot(join(root, 'blocks', 'calibration'), ['A'], cfg);
  const aa = plan.aa.map(({ index, group }) => {
    const blockDir = join(root, 'blocks', 'aa-' + index);
    const example = scoreSnapshot(blockDir, [group], cfg);
    assert.equal(example.missing, 0);
    assert.deepEqual({ input: example.input, gold: example.gold }, expectedSource);
    assert.deepEqual(example.predictions[group], expected.predictions.A);
    assert.deepEqual(example.metrics[group], expected.metrics.A);
    assert.equal(readJson(join(blockDir, 'manifest.json')).unexpectedHttpErrors, 0);
    const reversed = predict(
      example.predictions[group].map((row) => row.registration),
      [...example.rows].reverse(),
      'A',
      cfg.baselineStep,
    );
    assert.deepEqual(reversed, expected.predictions.A);
    assert.deepEqual(readJson(join(blockDir, 'metrics.json'))[group], example.metrics[group]);
    return { index, group, accuracy: example.metrics[group].interrupted.accuracy };
  });
  const ids = calibration.gold.map((row) => row.registration);
  assert.deepEqual(
    predict(ids, calibration.rows, 'B', cfg.baselineStep),
    predict(ids, [...calibration.rows].reverse(), 'B', cfg.baselineStep),
  );
  const { registration } = sessions.find((session) => session.name === 'two-answers');
  const noStart = calibration.rows.filter(
    ({ statement }) => statement.context.registration === registration && statement.verb.id !== VERBS.start,
  );
  assert.equal(noStart.length, 2);
  for (const mode of ['A', 'B'])
    assert.equal(predict([registration], noStart, mode, cfg.baselineStep)[0].step, null);
  const clean = examples.filter((row) => ['start-only', 'identical-retry', 'two-answers'].includes(row.name));
  const cleanAccuracy = (mode) => (100 * clean.filter((row) => row[mode] === row.gold).length) / clean.length;
  assert.equal(clean.length, 3);
  assert.equal(cleanAccuracy('a'), 100 / 3);
  assert.equal(cleanAccuracy('b'), 100);
  return {
    calibration: {
      examples,
      cleanAccuracyA: cleanAccuracy('a'),
      cleanAccuracyB: cleanAccuracy('b'),
      duplicate: true,
      conflict: true,
      invalid: true,
    },
    aa: {
      repetitions: aa,
      spreadPp: Math.max(...aa.map((row) => row.accuracy)) - Math.min(...aa.map((row) => row.accuracy)),
      differencePp: 0,
      exactPermutationPValue: 1,
      identical: true,
      invariantToRowOrder: true,
    },
  };
}

export function verifyPreflight(root, cfg, plan, fixtures) {
  const checks = readCalibration(root, cfg, plan, fixtures);
  const warmupDir = join(root, 'blocks', 'warmup');
  const warmup = scoreSnapshot(warmupDir, ['B'], cfg);
  assert.equal(warmup.gold.length, cfg.warmupSessions);
  assert.equal(warmup.missing, 0);
  assert.equal(warmup.metrics.B.completed.correct, cfg.warmupSessions);
  assert.equal(readJson(join(warmupDir, 'manifest.json')).unexpectedHttpErrors, 0);
  return { ...checks, warmup: { sessions: warmup.gold.length, statements: warmup.rows.length } };
}

export function analyze(root, output = root) {
  const manifest = readJson(join(root, 'manifest.json'));
  const cfg = manifest.config;
  assert.equal(manifest.configHash, hash(canonical(cfg)), 'Campaign config hash differs');
  const fixturePath = join(root, 'calibration-fixture.json');
  if (manifest.formatVersion >= 2) assert.ok(existsSync(fixturePath), 'Calibration fixture is missing');
  const fixtures = readJson(existsSync(fixturePath) ? fixturePath : 'fixtures/calibration.json');
  assert.equal(
    manifest.calibrationFixtureHash,
    hash(canonical(fixtures)),
    'Calibration fixture hash differs',
  );
  const plan = readJson(join(root, 'schedule.json'));
  assert.deepEqual(plan, schedule(cfg));
  const checks = verifyPreflight(root, cfg, plan, fixtures);
  const checkpoint = join(root, 'preflight.json');
  if (manifest.formatVersion >= 2) assert.ok(existsSync(checkpoint), 'Preflight checkpoint is missing');
  if (existsSync(checkpoint)) {
    const { checkedAt, ...evidence } = readJson(checkpoint);
    assert.deepEqual(evidence, checks);
    const firstBlock = readJson(join(root, 'blocks', 'main-1', 'manifest.json'));
    assert.ok(
      Date.parse(checkedAt) <= Date.parse(firstBlock.startedAt),
      'Preflight was recorded after main blocks started',
    );
  }
  const inputs = [];
  const goldRows = [];
  const statements = [];
  const predictions = [];
  const ops = [];
  const matrices = { A: { interrupted: [], completed: [] }, B: { interrupted: [], completed: [] } };
  const registrations = new Set();
  const blocks = plan.main.map(({ index, seed, order }) => {
    const dir = join(root, 'blocks', 'main-' + index);
    const {
      input,
      gold,
      rows,
      missing,
      requests,
      predictions: output,
      metrics,
    } = scoreSnapshot(dir, [...order], cfg);
    assert.deepEqual({ input, gold }, sourceRows(generateBlock(seed, cfg)), 'Unexpected seeded source');
    for (const { registration } of gold) {
      assert.ok(!registrations.has(registration), 'Registration appears in multiple blocks');
      registrations.add(registration);
    }
    const tag = (list) => list.map((row) => ({ block: index, ...row }));
    inputs.push(...tag(input));
    goldRows.push(...tag(gold));
    statements.push(...tag(rows));
    for (const mode of ['A', 'B']) {
      predictions.push(
        ...tag(
          output[mode].map((row) => ({
            mode,
            ...row,
            correct: gold.find((item) => item.registration === row.registration).lastAnswered === row.step,
          })),
        ),
      );
      for (const slice of ['interrupted', 'completed'])
        matrices[mode][slice].push(metrics[mode][slice].matrix);
    }
    const operation = readJson(join(dir, 'manifest.json'));
    assert.deepEqual(operation.parameters, { index, seed, order });
    assert.equal(operation.httpAttempts, requests.length);
    assert.equal(operation.status, 'completed');
    assert.equal(operation.statements, rows.length);
    assert.equal(operation.unexpectedHttpErrors, requests.filter((row) => !row.expected).length);
    assert.equal(operation.retries, requests.filter((row) => row.reason === 'retry-after-error').length);
    assert.deepEqual(readJson(join(dir, 'metrics.json')), metrics);
    ops.push(...requests);
    return {
      block: index,
      seed,
      order,
      interrupted: metrics.A.interrupted.n,
      completed: metrics.A.completed.n,
      correctA: metrics.A.interrupted.correct,
      correctB: metrics.B.interrupted.correct,
      accuracyA: metrics.A.interrupted.accuracy,
      accuracyB: metrics.B.interrupted.accuracy,
      deltaPp:
        (100 * (metrics.B.interrupted.correct - metrics.A.interrupted.correct)) / metrics.A.interrupted.n,
      correctCompletedA: metrics.A.completed.correct,
      correctCompletedB: metrics.B.completed.correct,
      unknownA: metrics.A.interrupted.unknown,
      unknownB: metrics.B.interrupted.unknown,
      unknownCompletedA: metrics.A.completed.unknown,
      unknownCompletedB: metrics.B.completed.unknown,
      statements: rows.length,
      missing,
      httpErrors: operation.unexpectedHttpErrors,
      retries: operation.retries,
    };
  });
  const operational = readJson(join(root, 'operational.json'));
  assert.equal(operational.smoke.api, true);
  assert.equal(operational.smoke.web, true);
  assert.equal(operational.smoke.prometheus, true);
  checks.smoke = operational.smoke;
  const cpu = operational.cpuWindows;
  const sustained = cpu.reduce(
    (state, row) => {
      const current = row.full && row.percent >= cfg.cpuThresholdPercent ? state.current + 1 : 0;
      return { current, longest: Math.max(state.longest, current) };
    },
    { current: 0, longest: 0 },
  );
  checks.generator = {
    source: operational.cpuSource,
    windows: cpu.length,
    fullWindows: cpu.filter((row) => row.full).length,
    peakPercent: Math.max(...cpu.map((row) => row.percent)),
    peakFullPercent: Math.max(0, ...cpu.filter((row) => row.full).map((row) => row.percent)),
    longestAboveThreshold: sustained.longest,
    passed: cpu.some((row) => row.full) && sustained.longest < cfg.cpuConsecutiveWindows,
  };
  if (manifest.formatVersion >= 2) {
    const samples = operational.dockerStats.map(({ capturedAt, sample }) => {
      assert.ok(Number.isFinite(Date.parse(capturedAt)));
      assert.match(sample.CPUPerc, /^\d+(\.\d+)?%$/);
      return Number.parseFloat(sample.CPUPerc);
    });
    const required = cfg.cpuWindowMs >= 1000;
    const peakPercent = samples.length ? Math.max(...samples) : null;
    const passed =
      (!required || samples.length > 0) && (peakPercent === null || peakPercent < 80 || !required);
    checks.generator.dockerStats = { samples: samples.length, peakPercent, required, passed };
    checks.generator.passed &&= passed;
  }
  const differences = blocks.map((row) => row.deltaPp);
  const accuracyA = blocks.map((row) => row.accuracyA);
  const accuracyB = blocks.map((row) => row.accuracyB);
  const pValue = binomialUpper(blocks.length, differences.filter((delta) => delta > 0).length);
  const ci95Pp = bootstrapMean(differences, cfg);
  checks.stability = {
    delta: trend(differences, cfg),
    accuracyA: trend(accuracyA, cfg),
    accuracyB: trend(accuracyB, cfg),
  };
  checks.stability.passed =
    Math.min(
      checks.stability.delta.pValue,
      checks.stability.accuracyA.pValue,
      checks.stability.accuracyB.pValue,
    ) >=
    cfg.alpha / 3;
  const sum = (key) => blocks.reduce((total, row) => total + row[key], 0);
  const sumMatrix = (list) =>
    list[0].map((row, y) => row.map((_, x) => list.reduce((total, table) => total + table[y][x], 0)));
  const summary = {
    blocks: blocks.length,
    sessions: goldRows.length,
    interrupted: sum('interrupted'),
    completed: sum('completed'),
    statements: statements.length,
    missing: sum('missing'),
    httpErrors: sum('httpErrors'),
    retries: sum('retries'),
    accuracyA: describe(accuracyA),
    accuracyB: describe(accuracyB),
    correctA: sum('correctA'),
    correctB: sum('correctB'),
    correctCompletedA: sum('correctCompletedA'),
    correctCompletedB: sum('correctCompletedB'),
    unknownA: sum('unknownA'),
    unknownB: sum('unknownB'),
    unknownCompletedA: sum('unknownCompletedA'),
    unknownCompletedB: sum('unknownCompletedB'),
    matrices: Object.fromEntries(
      Object.entries(matrices).map(([mode, slices]) => [
        mode,
        Object.fromEntries(Object.entries(slices).map(([key, list]) => [key, sumMatrix(list)])),
      ]),
    ),
    effect: {
      ...describe(differences),
      positiveBlocks: differences.filter((value) => value > 0).length,
      pValue,
      ci95Pp,
    },
    thresholds: { alpha: cfg.alpha, minEffectPp: cfg.minEffectPp },
    inference: pValue < cfg.alpha && ci95Pp[0] >= cfg.minEffectPp ? 'criteria_met' : 'criteria_not_met',
  };
  const elapsed = ops.filter((row) => row.status === 200).map((row) => row.elapsedMs);
  checks.http = {
    attempts: ops.length,
    p50Ms: quantile(elapsed, 0.5),
    p95Ms: quantile(elapsed, 0.95),
    p99Ms: quantile(elapsed, 0.99),
    errors: sum('httpErrors'),
  };
  checks.canInterpret = checks.generator.passed && checks.stability.passed;
  mkdirSync(output, { recursive: true });
  writeJson(join(output, 'schedule.json'), plan);
  writeLines(join(output, 'input.jsonl'), inputs);
  writeLines(join(output, 'gold.jsonl'), goldRows);
  writeLines(join(output, 'statements.jsonl'), statements);
  writeCsv(join(output, 'predictions.csv'), predictions);
  writeCsv(join(output, 'block_metrics.csv'), blocks);
  writeJson(join(output, 'summary.json'), summary);
  writeJson(join(output, 'checks.json'), checks);
  drawCharts(output, blocks, elapsed);
  return { summary, checks };
}

function files(root, prefix = '') {
  return readdirSync(join(root, prefix), { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(prefix, entry.name);
      return entry.isDirectory() ? files(root, path) : path === 'SHA256SUMS' ? [] : [path];
    })
    .sort();
}

export function inventory(root) {
  return (
    files(root)
      .map((path) => hash(readFileSync(join(root, path))) + '  ' + path)
      .join('\n') + '\n'
  );
}

export function seal(root) {
  writeFileSync(join(root, 'SHA256SUMS'), inventory(root));
}

export function semanticHashes(root) {
  return Object.fromEntries(canonicalFiles.map((file) => [file, hash(readFileSync(join(root, file)))]));
}

export function sameHashes(a, b) {
  assert.equal(canonical(a), canonical(b), 'Canonical results differ');
}
