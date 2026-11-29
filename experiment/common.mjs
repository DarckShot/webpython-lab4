import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
      .join(',') +
    '}'
  );
}

export const hash = (value) => createHash('sha256').update(value).digest('hex');
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
export const readLines = (path) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
export const writeLines = (path, rows) =>
  writeFileSync(path, rows.map((row) => canonical(row) + '\n').join(''));

export function writeCsv(path, rows) {
  if (rows.length === 0) throw new Error('Cannot write CSV with no rows');
  const columns = Object.keys(rows[0]);
  const cell = (value) => '"' + String(value ?? 'unknown').replaceAll('"', '""') + '"';
  writeFileSync(
    path,
    [columns.join(','), ...rows.map((row) => columns.map((key) => cell(row[key])).join(','))].join('\n') +
      '\n',
  );
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(values, random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function loadConfig(name) {
  const config = readJson(join('fixtures', name));
  const { extends: parent, ...overrides } = config;
  const cfg = parent ? { ...readJson(join('fixtures', parent)), ...overrides } : overrides;
  const positive = [
    'completedPerBlock',
    'interruptedPerBlock',
    'warmupSessions',
    'warmupTimeoutMs',
    'blockTimeoutMs',
    'httpTimeoutMs',
    'aaRepetitions',
    'bootstrapResamples',
    'trendPermutations',
    'cpuWindowMs',
    'cpuConsecutiveWindows',
  ];
  const seed = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
  if (
    positive.some((key) => !Number.isSafeInteger(cfg[key]) || cfg[key] < 1) ||
    !Array.isArray(cfg.blockSeeds) ||
    cfg.blockSeeds.length < 2 ||
    cfg.blockSeeds.length % 2 ||
    !cfg.blockSeeds.every(seed) ||
    new Set(cfg.blockSeeds).size !== cfg.blockSeeds.length ||
    ![cfg.seed, cfg.bootstrapSeed, cfg.trendSeed].every(seed) ||
    !Array.isArray(cfg.interruptedWeights) ||
    cfg.interruptedWeights.length !== 3 ||
    !cfg.interruptedWeights.every((weight) => Number.isFinite(weight) && weight >= 0 && weight <= 1) ||
    Math.abs(cfg.interruptedWeights.reduce((a, b) => a + b, 0) - 1) > 1e-9 ||
    !Number.isInteger(cfg.baselineStep) ||
    cfg.baselineStep < 0 ||
    cfg.baselineStep > 2 ||
    typeof cfg.randomizeOrder !== 'boolean' ||
    cfg.aaRepetitions !== 10 ||
    !Number.isInteger(cfg.httpRetries) ||
    cfg.httpRetries < 0 ||
    !(cfg.alpha > 0 && cfg.alpha < 1) ||
    !(cfg.minEffectPp > 0 && cfg.minEffectPp <= 100) ||
    !(cfg.cpuThresholdPercent > 0 && cfg.cpuThresholdPercent <= 100) ||
    !Number.isFinite(Date.parse(cfg.logicalEpoch))
  ) {
    throw new Error('Invalid campaign configuration: ' + name);
  }
  return cfg;
}
