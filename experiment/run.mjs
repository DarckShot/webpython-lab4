import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, freemem, hostname, platform, release, totalmem } from 'node:os';
import pg from 'pg';
import { analyze, scoreSnapshot, seal, semanticHashes, verifyPreflight } from './analysis.mjs';
import { hash, loadConfig, readJson, writeJson, writeLines, canonical } from './common.mjs';
import { generateBlock, makeSessions, schedule, sourceRows } from './scenarios.mjs';
import { monitorCpu } from './cpu.mjs';

const { Client } = pg;
const fixture = process.argv[2] ?? 'campaign.json';
const cfg = loadConfig(fixture);
const api = process.env.API_URL ?? 'http://api:3001';
const metricsUrl = 'http://prometheus:9090';
const web = 'http://web:3000';
const fixtures = readJson('fixtures/calibration.json');
const id = 'campaign-' + randomUUID();
const root = join('runs', id);
const logPath = join(root, 'driver.log');
const eventDate = () => new Date().toISOString();
const log = (message) => {
  const line = eventDate() + ' ' + message;
  appendFileSync(logPath, line + '\n');
  console.log(line);
};

async function smoke() {
  const get = (url) => fetch(url, { signal: AbortSignal.timeout(cfg.httpTimeoutMs) });
  const [health, page, direct] = await Promise.all([
    get(api + '/health'),
    get(web + '/'),
    get(api + '/metrics'),
  ]);
  assert.ok(health.ok && (await health.json()).status === 'ok');
  assert.ok(page.ok && (await page.text()).includes('Основы веба'));
  assert.ok(direct.ok && (await direct.text()).includes('quiz_events_total'));
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await get(metricsUrl + '/api/v1/query?query=up%7Bjob%3D%22nest%22%7D');
    const series = (await response.json()).data?.result ?? [];
    if (response.ok && series.some((row) => row.value[1] === '1')) {
      return { api: true, web: true, prometheus: true };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Prometheus did not collect the Nest target');
}

if (process.env.SMOKE_ONLY === '1') {
  console.log(await smoke());
} else {
  await campaign();
}

async function campaign() {
  const readOnly = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: cfg.httpTimeoutMs,
    statement_timeout: cfg.httpTimeoutMs,
    query_timeout: cfg.httpTimeoutMs,
  });
  const metadata = {
    gitCommit: process.env.GIT_COMMIT,
    sourceTree: process.env.SOURCE_TREE,
    gitDirty: process.env.GIT_DIRTY === 'true',
    docker: JSON.parse(process.env.DOCKER_VERSION_JSON ?? '{}'),
    dockerInfo: JSON.parse(process.env.DOCKER_INFO_JSON ?? '{}'),
    compose: process.env.COMPOSE_VERSION,
    images: JSON.parse(process.env.IMAGES_JSON ?? '[]'),
    host: {
      os: process.env.HOST_OS,
      arch: process.env.HOST_ARCH,
      cpu: process.env.HOST_CPU,
      logicalCpus: Number(process.env.HOST_CPUS),
      memoryBytes: Number(process.env.HOST_MEMORY),
    },
    runner: {
      node: process.version,
      hostname: hostname(),
      os: platform(),
      kernel: release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      totalMemoryBytes: totalmem(),
      freeMemoryBytes: freemem(),
      limits: { cpu: 1, memoryMiB: 256 },
    },
  };
  assert.match(metadata.gitCommit ?? '', /^[a-f0-9]{40}$/);
  assert.match(metadata.sourceTree ?? '', /^[a-f0-9]{40}$/);
  assert.equal(metadata.images.length, 6);
  mkdirSync(join(root, 'blocks'), { recursive: true });
  const manifest = {
    id,
    formatVersion: 2,
    startedAt: eventDate(),
    status: 'running',
    ...metadata,
    configFile: fixture,
    config: cfg,
    configHash: hash(canonical(cfg)),
    calibrationFixtureHash: hash(canonical(fixtures)),
  };
  const plan = schedule(cfg);
  writeJson(join(root, 'schedule.json'), plan);
  writeJson(join(root, 'calibration-fixture.json'), fixtures);
  writeJson(join(root, 'manifest.json'), manifest);
  let stopCpu;
  let collectionStartedAt;
  try {
    const smokeResult = await smoke();
    await readOnly.connect();
    manifest.postgres = (await readOnly.query('SHOW server_version')).rows[0].server_version;
    collectionStartedAt = eventDate();
    stopCpu = await monitorCpu(cfg.cpuWindowMs);
    const warmup = makeSessions(
      Array.from({ length: cfg.warmupSessions }, (_, index) => ({
        name: 'warmup-' + index,
        depth: 3,
        completed: true,
      })),
      'warmup',
      cfg,
    );
    await capture(
      readOnly,
      'warmup',
      warmup,
      { sessions: cfg.warmupSessions },
      metadata,
      cfg.warmupTimeoutMs,
    );
    const calibration = makeSessions(fixtures, 'calibration', cfg);
    await capture(
      readOnly,
      'calibration',
      calibration,
      { cases: fixtures.length },
      metadata,
      cfg.blockTimeoutMs,
      true,
    );
    for (const repetition of plan.aa) {
      await capture(
        readOnly,
        'aa-' + repetition.index,
        calibration,
        repetition,
        metadata,
        cfg.blockTimeoutMs,
      );
    }
    const preflight = verifyPreflight(root, cfg, plan, fixtures);
    writeJson(join(root, 'preflight.json'), { checkedAt: eventDate(), ...preflight });
    log('Preflight passed: warmup, calibration and A/A verified before the main blocks');
    for (const block of plan.main) {
      await capture(
        readOnly,
        'main-' + block.index,
        generateBlock(block.seed, cfg),
        block,
        metadata,
        cfg.blockTimeoutMs,
      );
    }
    const operational = { smoke: smokeResult, ...(await stopCpu()) };
    operational.dockerStats = hostSamples(collectionStartedAt);
    stopCpu = undefined;
    writeJson(join(root, 'operational.json'), operational);
    const { summary, checks } = analyze(root);
    manifest.status = 'completed';
    manifest.endedAt = eventDate();
    manifest.canonicalHashes = semanticHashes(root);
    manifest.decision = checks.canInterpret ? summary.inference : 'instrument_checks_failed';
    writeJson(join(root, 'manifest.json'), manifest);
    log('Result: ' + manifest.decision + ' in ' + root);
    seal(root);
    const pointer = join('runs', '.' + id);
    writeFileSync(pointer, id + '\n');
    renameSync(pointer, 'runs/latest.txt');
    if (!checks.canInterpret) process.exitCode = 1;
  } catch (error) {
    if (stopCpu) {
      try {
        writeJson(join(root, 'cpu-partial.json'), {
          ...(await stopCpu()),
          dockerStats: hostSamples(collectionStartedAt),
        });
      } catch (cpuError) {
        log(String(cpuError));
      }
    }
    manifest.status = 'incomplete';
    manifest.endedAt = eventDate();
    manifest.error = error.message;
    writeJson(join(root, 'manifest.json'), manifest);
    log(error.stack);
    seal(root);
    throw error;
  } finally {
    await readOnly.end();
  }
}

function hostSamples(startedAt) {
  const path = process.env.DOCKER_STATS_FILE;
  if (!path) return [];
  // Discard a line that the host may still be appending.
  return readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((line) => JSON.parse(line))
    .filter(
      ({ capturedAt, sample }) =>
        sample.PIDs !== '0' &&
        /^\d+(\.\d+)?%$/.test(sample.CPUPerc) &&
        Date.parse(capturedAt) + 1000 >= Date.parse(startedAt),
    );
}

async function capture(db, name, sessions, parameters, metadata, timeoutMs, diagnostics = false) {
  const runId = id + '-' + name;
  const dir = join(root, 'blocks', name);
  mkdirSync(dir);
  const { input, gold } = sourceRows(sessions);
  writeLines(join(dir, 'input.jsonl'), input);
  writeLines(join(dir, 'gold.jsonl'), gold);
  const requestsPath = join(dir, 'http.jsonl');
  writeFileSync(requestsPath, '');
  const started = performance.now();
  const deadline = AbortSignal.timeout(timeoutMs);
  const run = {
    name,
    runId,
    status: 'running',
    startedAt: eventDate(),
    parameters,
    seed: parameters.seed ?? cfg.seed,
    campaignSeed: cfg.seed,
    configHash: hash(canonical(cfg)),
    ...metadata,
    timeoutMs,
    registrations: gold.length,
    httpAttempts: 0,
    unexpectedHttpErrors: 0,
    retries: 0,
  };
  writeJson(join(dir, 'manifest.json'), run);

  async function request(event, expectedStatus = 200, reason = 'event') {
    deadline.throwIfAborted();
    const start = performance.now();
    let status = 0,
      outcome = null,
      responseId = null,
      error = null;
    try {
      const response = await fetch(api + '/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...event, run_id: runId }),
        signal: AbortSignal.any([deadline, AbortSignal.timeout(cfg.httpTimeoutMs)]),
      });
      status = response.status;
      const body = await response.json();
      outcome = body.outcome ?? null;
      responseId = body.id ?? null;
    } catch (failure) {
      error = String(failure);
    }
    const expected =
      status === expectedStatus &&
      !error &&
      (expectedStatus !== 200 ||
        (responseId === event.id && (outcome === 'inserted' || outcome === 'duplicate')));
    run.httpAttempts++;
    if (!expected) run.unexpectedHttpErrors++;
    appendFileSync(
      requestsPath,
      canonical({
        id: event.id,
        registration: event.registration,
        expectedStatus,
        status,
        outcome,
        responseId,
        reason,
        expected,
        error,
        elapsedMs: performance.now() - start,
      }) + '\n',
    );
    deadline.throwIfAborted();
    return { status, outcome, expected };
  }

  try {
    const cases = [];
    let duplicate = false,
      conflict = false,
      invalid = false;
    for (const session of sessions) {
      for (const event of session.events) {
        if (event.sequence === session.omitSequence) continue;
        let result = await request(event);
        for (
          let retry = 0;
          !result.expected && retry < cfg.httpRetries && (result.status === 0 || result.status >= 500);
          retry++
        ) {
          run.retries++;
          result = await request(event, 200, 'retry-after-error');
        }
        if (event.sequence === session.duplicateSequence) {
          const repeated = await request(event, 200, 'planned-duplicate');
          const passed = repeated.expected && repeated.outcome === 'duplicate';
          if (!passed) throw new Error('Planned duplicate was not idempotent');
          duplicate = true;
          if (diagnostics) {
            const different = event.response === 'get' ? 'post' : 'get';
            conflict = (await request({ ...event, response: different }, 409, 'conflict')).expected;
            invalid = (await request({ ...event, question: 99 }, 400, 'invalid')).expected;
          }
        }
      }
      if (diagnostics)
        cases.push({
          name: session.name,
          registration: session.registration,
          expectedA: session.expectedA,
          expectedB: session.expectedB,
        });
    }
    deadline.throwIfAborted();
    // One SELECT gives both classifiers the same PostgreSQL statement snapshot.
    const { rows } = await db.query(
      'SELECT sequence, statement FROM statements WHERE run_id=$1 ORDER BY registration, sequence, statement_id',
      [runId],
    );
    deadline.throwIfAborted();
    run.statements = rows.length;
    writeLines(join(dir, 'statements.jsonl'), rows);
    if (diagnostics) {
      assert.ok(duplicate && conflict && invalid && run.unexpectedHttpErrors === 0);
      writeJson(join(dir, 'checks.json'), { cases, duplicate, conflict, invalid });
    }
    const modes = parameters.order
      ? [...parameters.order]
      : parameters.group
        ? [parameters.group]
        : ['A', 'B'];
    const { metrics } = scoreSnapshot(dir, modes, cfg);
    writeJson(join(dir, 'metrics.json'), metrics);
    deadline.throwIfAborted();
    assert.ok(performance.now() - started <= timeoutMs, 'Block exceeded its deadline');
    run.status = 'completed';
    log(
      name +
        ': ' +
        gold.length +
        ' registrations, ' +
        rows.length +
        ' statements, ' +
        run.unexpectedHttpErrors +
        ' unexpected HTTP outcomes',
    );
  } catch (error) {
    run.status = 'incomplete';
    run.error = error.message;
    throw error;
  } finally {
    run.endedAt = eventDate();
    run.elapsedMs = performance.now() - started;
    writeJson(join(dir, 'manifest.json'), run);
  }
}
