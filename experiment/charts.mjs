import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, quantile } from './statistics.mjs';

const color = { a: '#245aa5', b: '#14744d', effect: '#8b4624', grid: '#dce6ef', ink: '#132131' };
const left = 77, right = 703, top = 55, bottom = 303;
const line = (x1, y1, x2, y2, stroke = color.grid, width = 1) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}" />`;
const label = (x, y, value, anchor = 'middle', size = 13) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}">${value}</text>`;
const dot = (x, y, fill) => `<circle cx="${x}" cy="${y}" r="3.6" fill="${fill}" />`;
const path = (points, stroke) =>
  `<polyline points="${points.map(point => point.join(',')).join(' ')}" fill="none" stroke="${stroke}" stroke-width="2" />`;
const scale = (a, b, from, to) => value => from + (value - a) * (to - from) / (b - a);

function canvas(out, file, title, xLabel, yLabel, lines) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="740" height="367" viewBox="0 0 740 367" role="img">
  <title>${title}</title><rect width="740" height="367" fill="#fff"/>
  <g font-family="Arial, sans-serif" fill="${color.ink}">
  ${label(left, 30, title, 'start', 19)}${label((left + right) / 2, 352, xLabel)}
  <g transform="rotate(-90 19 180)">${label(19, 180, yLabel)}</g>
  ${lines.join('\n')}${line(left, bottom, right, bottom, '#63758a')}${line(left, top, left, bottom, '#63758a')}
  </g></svg>\n`;
  writeFileSync(join(out, file + '.svg'), svg);
}

function grid(ticks, y) {
  return ticks.flatMap(value => [line(left, y(value), right, y(value)), label(left - 10, y(value) + 4, value, 'end')]);
}

export function drawCharts(out, blocks, elapsed) {
  const y = scale(0, 105, bottom, top);
  const ticks = [0, 20, 40, 60, 80, 100];
  const box = grid(ticks, y);
  for (const [index, mode] of ['A', 'B'].entries()) {
    const values = blocks.map(row => row['accuracy' + mode]);
    const x = 265 + 250 * index;
    const { min, max, q1, q3, median } = describe(values);
    const ink = index ? color.b : color.a;
    box.push(line(x, y(min), x, y(max), ink), line(x - 12, y(min), x + 12, y(min), ink), line(x - 12, y(max), x + 12, y(max), ink),
      `<rect x="${x - 26}" y="${y(q3)}" width="52" height="${Math.max(1, y(q1) - y(q3))}" fill="#edf4fa" stroke="${ink}" />`,
      line(x - 26, y(median), x + 26, y(median), ink, 2),
      ...values.map((value, i) => dot(x + (i % 11 - 5) * 7, y(value) - Math.floor(i / 11) * 3, ink)),
      label(x, 329, index ? 'B · пошаговый журнал' : 'A · старт и финиш'));
  }
  canvas(out, 'accuracy', 'Точность по блокам на прерванных сессиях', 'Проекция журнала', 'Точность, %', box);

  const tx = scale(1, blocks.length, left, right);
  const ty = scale(-100, 105, bottom, top);
  const time = grid([-100, -50, 0, 50, 100], ty);
  for (const row of blocks) {
    time.push(label(tx(row.block), 326, row.block));
  }
  for (const [key, ink, yy, name] of [
    ['accuracyA', color.a, 233, 'A · %'], ['accuracyB', color.b, 253, 'B · %'], ['deltaPp', color.effect, 273, 'B − A · п.п.'],
  ]) {
    const points = blocks.map(row => [tx(row.block), ty(row[key])]);
    time.push(path(points, ink), ...points.map(([x, y]) => dot(x, y, ink)), dot(560, yy - 4, ink), label(570, yy, name, 'start'));
  }
  canvas(out, 'stability', 'Точность и парный эффект в порядке выполнения', 'Порядковый номер блока', 'Значение, % или п.п.', time);

  const max = Math.max(1, ...elapsed);
  const timeScale = scale(0, max, left, right);
  const latency = grid(ticks, y);
  const sorted = [...elapsed].sort((a, b) => a - b);
  const points = [[left, bottom]];
  for (const [i, value] of sorted.entries()) {
    points.push([timeScale(value), y(100 * i / sorted.length)], [timeScale(value), y(100 * (i + 1) / sorted.length)]);
  }
  latency.push(path(points, color.a));
  for (const fraction of [0, .25, .50, .75, 1]) {
    const value = max * fraction;
    latency.push(label(timeScale(value), 326, value.toFixed(1)));
  }
  if (elapsed.length) {
    const p95 = quantile(elapsed, .95);
    latency.push(line(timeScale(p95), y(95), timeScale(p95), bottom, color.effect), label(410, 267, `p95 = ${p95.toFixed(2)} мс`, 'start'));
  }
  canvas(out, 'latency-ecdf', 'Эмпирическая функция распределения задержки HTTP', 'Время запроса, мс', 'Доля запросов, %', latency);
}
