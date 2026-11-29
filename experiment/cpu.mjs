import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

export async function monitorCpu(windowMs) {
  const usage = async () => {
    const stat = await readFile('/sys/fs/cgroup/cpu.stat', 'utf8');
    const match = /^usage_usec (\d+)$/m.exec(stat);
    if (!match) throw new Error('Expected cgroup v2 CPU accounting');
    return Number(match[1]);
  };
  let previous = { time: performance.now(), cpu: await usage() };
  const windows = [];
  let sampling = Promise.resolve();
  let error;
  async function sample() {
    const next = { cpu: await usage(), time: performance.now() };
    const ms = next.time - previous.time;
    if (ms >= 1)
      windows.push({ ms, percent: (next.cpu - previous.cpu) / 10 / ms, full: ms >= windowMs * 0.9 });
    previous = next;
  }
  const timer = setInterval(() => {
    sampling = sampling.then(sample).catch((reason) => {
      error = reason;
    });
  }, windowMs);
  return async () => {
    clearInterval(timer);
    await sampling;
    if (error) throw error;
    await sample();
    return { cpuSource: 'Linux cgroup v2 cpu.stat usage_usec; 100% = 1 vCPU', cpuWindows: windows };
  };
}
