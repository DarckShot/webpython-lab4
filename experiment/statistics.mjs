import { mulberry32, shuffle } from './common.mjs';

export const mean = (samples) => samples.reduce((sum, value) => sum + value, 0) / samples.length;
export function quantile(samples, p) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}
export function describe(samples) {
  return {
    n: samples.length,
    mean: mean(samples),
    median: quantile(samples, 0.5),
    sd:
      samples.length > 1
        ? Math.sqrt(
            samples.reduce((sum, value) => sum + (value - mean(samples)) ** 2, 0) / (samples.length - 1),
          )
        : 0,
    min: Math.min(...samples),
    q1: quantile(samples, 0.25),
    q3: quantile(samples, 0.75),
    max: Math.max(...samples),
    iqr: quantile(samples, 0.75) - quantile(samples, 0.25),
  };
}

export function bootstrapMean(values, cfg) {
  const random = mulberry32(cfg.bootstrapSeed);
  const samples = Array.from({ length: cfg.bootstrapResamples }, () =>
    mean(values.map(() => values[Math.floor(random() * values.length)])),
  );
  return [quantile(samples, 0.025), quantile(samples, 0.975)];
}

export function binomialUpper(n, positives) {
  let coefficient = 1;
  let tail = 0;
  for (let k = 0; k <= n; k++) {
    if (k >= positives) tail += coefficient;
    coefficient *= (n - k) / (k + 1);
  }
  return tail / 2 ** n;
}

function rank(samples) {
  const sorted = samples.map((value, i) => ({ value, i })).sort((a, b) => a.value - b.value);
  const out = [];
  for (let i = 0; i < sorted.length;) {
    let end = i + 1;
    while (sorted[end]?.value === sorted[i].value) end++;
    for (let j = i; j < end; j++) out[sorted[j].i] = (i + end - 1) / 2;
    i = end;
  }
  return out;
}

export function trend(samples, cfg) {
  const y = rank(samples);
  const center = (y.length - 1) / 2;
  const centered = y.map((value) => value - center);
  const x = y.map((_, index) => index - center);
  const denominator = Math.sqrt(
    x.reduce((sum, value) => sum + value ** 2, 0) * centered.reduce((sum, value) => sum + value ** 2, 0),
  );
  if (denominator === 0) return { rho: null, pValue: 1, constant: true };
  const statistic = (values) => Math.abs(values.reduce((sum, value, index) => sum + value * x[index], 0));
  const observed = centered.reduce((sum, value, index) => sum + value * x[index], 0);
  const random = mulberry32(cfg.trendSeed);
  let extreme = 1;
  for (let i = 0; i < cfg.trendPermutations; i++) {
    if (statistic(shuffle(centered, random)) >= Math.abs(observed)) extreme++;
  }
  return { rho: observed / denominator, pValue: extreme / (cfg.trendPermutations + 1), constant: false };
}
