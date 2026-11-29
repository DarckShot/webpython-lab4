import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, quantile } from './statistics.mjs';

const color = { a: '#20529b', b: '#12734d', effect: '#904122', grid: '#dae4ed', ink: '#132131' };
const left = 77,
  right = 705,
  top = 92,
  bottom = 332;
const line = (x1, y1, x2, y2, stroke = color.grid, width = 1, dash = '') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
const label = (x, y, value, anchor = 'middle', size = 14) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}">${value}</text>`;
function marker(x, y, fill, shape = 'circle') {
  if (shape === 'square')
    return `<rect x="${x - 3.3}" y="${y - 3.3}" width="6.6" height="6.6" fill="${fill}" />`;
  if (shape === 'diamond')
    return `<path d="M${x} ${y - 4.5} l4.5 4.5 -4.5 4.5 -4.5 -4.5 Z" fill="${fill}" />`;
  return `<circle cx="${x}" cy="${y}" r="3.5" fill="${fill}" />`;
}
const path = (points, stroke, dash = '') =>
  `<polyline points="${points.map((point) => point.join(',')).join(' ')}" fill="none" stroke="${stroke}" stroke-width="2.4"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
const scale = (a, b, from, to) => (value) => from + ((value - a) * (to - from)) / (b - a);

function canvas(out, file, title, description, xLabel, yLabel, lines) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="740" height="395" viewBox="0 0 740 395" role="img" aria-labelledby="title description">
  <title id="title">${title}</title><desc id="description">${description}</desc>
  <rect width="740" height="395" fill="#fff"/>
  <g font-family="Arial, sans-serif" fill="${color.ink}">
  ${label(left, 29, title, 'start', 20)}${label((left + right) / 2, 382, xLabel)}
  <g transform="rotate(-90 22 212)">${label(22, 212, yLabel)}</g>
  ${lines.join('\n')}${line(left, bottom, right, bottom, '#63758a')}${line(left, top, left, bottom, '#63758a')}
  </g></svg>\n`;
  writeFileSync(join(out, file + '.svg'), svg);
}

function grid(ticks, y) {
  return ticks.flatMap((value) => [
    line(left, y(value), right, y(value)),
    label(left - 10, y(value) + 4, value, 'end'),
  ]);
}

function legend(x, text, ink, dash = '', shape = '') {
  return [
    line(x, 59, x + 26, 59, ink, 2.4, dash),
    ...(shape ? [marker(x + 13, 59, ink, shape)] : []),
    label(x + 33, 64, text, 'start', 14),
  ];
}

export function drawCharts(out, blocks, elapsed) {
  const y = scale(0, 108, bottom, top);
  const ticks = [0, 20, 40, 60, 80, 100];
  const box = [
    ...legend(left, 'A · старт и финиш', color.a, '', 'circle'),
    ...legend(288, 'B · пошаговый xAPI', color.b, '', 'square'),
    label(511, 64, 'Метка = один блок', 'start'),
    ...grid(ticks, y),
  ];
  for (const [index, mode] of ['A', 'B'].entries()) {
    const values = blocks.map((row) => row['accuracy' + mode]);
    const x = 265 + 250 * index;
    const { min, max, q1, q3, median } = describe(values);
    const ink = index ? color.b : color.a;
    box.push(
      line(x, y(min), x, y(max), ink),
      line(x - 12, y(min), x + 12, y(min), ink),
      line(x - 12, y(max), x + 12, y(max), ink),
      `<rect x="${x - 26}" y="${y(q3)}" width="52" height="${Math.max(1, y(q1) - y(q3))}" fill="#edf4fa" stroke="${ink}" />`,
      line(x - 26, y(median), x + 26, y(median), ink, 2),
      ...values.map((value, i) =>
        marker(x + ((i % 10) - 4.5) * 8, y(value) - Math.floor(i / 10) * 7, ink, index ? 'square' : 'circle'),
      ),
      label(x, 355, mode),
    );
  }
  canvas(
    out,
    'accuracy',
    'Точность по блокам на прерванных сессиях',
    'Синяя серия A обозначена кругами, зелёная серия B — квадратами. Каждая метка соответствует одному блоку.',
    'Проекция журнала',
    'Точность, %',
    box,
  );

  const tx = scale(1, blocks.length, left + 10, right - 10);
  const min = Math.min(0, ...blocks.map((row) => row.deltaPp));
  const lowerTick = Math.floor(min / 20) * 20;
  const ty = scale(lowerTick, 108, bottom, top);
  const series = [
    { key: 'accuracyA', ink: color.a, x: left, name: 'A · точность, %', shape: 'circle', dash: '' },
    { key: 'accuracyB', ink: color.b, x: 267, name: 'B · точность, %', shape: 'square', dash: '7 5' },
    {
      key: 'deltaPp',
      ink: color.effect,
      x: 468,
      name: 'B − A · эффект, п.п.',
      shape: 'diamond',
      dash: '2 4',
    },
  ];
  const time = [
    ...series.flatMap((item) => legend(item.x, item.name, item.ink, item.dash, item.shape)),
    ...grid(
      Array.from({ length: (100 - lowerTick) / 20 + 1 }, (_, i) => lowerTick + 20 * i),
      ty,
    ),
  ];
  for (const row of blocks) time.push(label(tx(row.block), 355, row.block));
  for (const { key, ink, shape, dash } of series) {
    const points = blocks.map((row) => [tx(row.block), ty(row[key])]);
    time.push(path(points, ink, dash), ...points.map(([x, y]) => marker(x, y, ink, shape)));
  }
  canvas(
    out,
    'stability',
    'Точность и парный эффект в порядке выполнения',
    'A — синяя сплошная линия с кругами; B — зелёный штрих с квадратами; разность B и A — коричневый пунктир с ромбами.',
    'Порядковый номер блока',
    'Значение, % или п.п.',
    time,
  );

  const max = elapsed.reduce((largest, value) => Math.max(largest, value), 1);
  const timeScale = scale(0, max, left, right);
  const p95 = quantile(elapsed, 0.95);
  const latency = [...legend(left, 'ECDF · успешные запросы HTTP', color.a), ...grid(ticks, y)];
  const sorted = [...elapsed].sort((a, b) => a - b);
  const points = [[left, bottom]];
  for (const [i, value] of sorted.entries()) {
    points.push(
      [timeScale(value), y((100 * i) / sorted.length)],
      [timeScale(value), y((100 * (i + 1)) / sorted.length)],
    );
  }
  if (sorted.length) latency.push(path(points, color.a));
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const value = max * fraction;
    latency.push(label(timeScale(value), 355, value.toFixed(1)));
  }
  if (p95 !== null) {
    const formatted = p95.toFixed(2).replace('.', ',');
    latency.push(
      ...legend(413, `p95 · ${formatted} мс`, color.effect, '5 4'),
      line(timeScale(p95), y(95), timeScale(p95), bottom, color.effect, 2, '5 4'),
    );
  }
  canvas(
    out,
    'latency-ecdf',
    'Эмпирическое распределение времени HTTP',
    'Синяя сплошная линия — доля успешных запросов до заданной задержки. Коричневый вертикальный штрих показывает 95-й перцентиль.',
    'Время запроса, мс',
    'Доля запросов, %',
    latency,
  );
}
