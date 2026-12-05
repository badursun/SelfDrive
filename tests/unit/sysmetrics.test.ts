import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'sd-sysmetrics-'));
process.env.HOME = home;
process.env.SELFDRIVE_HOME = join(home, 'data');
process.env.SELFDRIVE_PORT = '4391';

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realNow = Date.now.bind(Date);
let now = realNow();
let timers: { fn: () => void; at: number; active: boolean }[] = [];
let nextTimerId = 1;
let sm: typeof import('../../server/sysmetrics.ts');

globalThis.setTimeout = ((fn: () => void, ms = 0, ...args: unknown[]) => {
  const timer = { id: nextTimerId++, fn: () => fn(...args), at: now + ms, active: true };
  timers.push(timer);
  return timer;
}) as typeof setTimeout;
globalThis.clearTimeout = ((timer: { active?: boolean } | null) => {
  if (timer && typeof timer === 'object') timer.active = false;
}) as typeof clearTimeout;
Date.now = () => now;

async function waitFor(predicate: () => boolean, label: string) {
  const start = realNow();
  while (!predicate()) {
    if (realNow() - start > 5000) throw new Error(`timeout waiting for ${label}`);
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
  await new Promise((resolve) => realSetTimeout(resolve, 5));
}

function advanceClock(ms: number) {
  now += ms;
  const due = timers.filter((t) => t.active && t.at <= now);
  timers = timers.filter((t) => !(t.active && t.at <= now));
  for (const t of due) t.fn();
}

async function advance(expectedSamples: number, expectRefresh: boolean) {
  const prevTop = sm.metrics().top;
  const prevDisk = sm.metrics().disk;
  advanceClock(5000);
  await waitFor(() => sm.metrics().top !== prevTop, 'sample top update');
  await waitFor(() => sm.metrics().samples.length === expectedSamples, `sample count ${expectedSamples}`);
  if (expectRefresh) await waitFor(() => sm.metrics().disk !== prevDisk, 'disk refresh');
  return { disk: sm.metrics().disk, prevDisk };
}

test('disk stats keep a one-minute cadence after the sample buffer fills', async () => {
  try {
    sm = await import('../../server/sysmetrics.ts');
    sm.startMetrics();
    await waitFor(() => sm.metrics().samples.length === 1 && sm.metrics().disk !== null, 'first sample');
    const disk1 = sm.metrics().disk;

    let disk13 = null;
    for (let i = 2; i <= 13; i++) disk13 = (await advance(i, i === 13)).disk;
    assert.notEqual(disk13, disk1, 'control: disk must refresh after one minute');

    const step14 = await advance(14, false);
    assert.equal(step14.disk, disk13, 'control: disk must not refresh after only 5 seconds');

    let fullDisk = null;
    for (let i = 15; i <= 361; i++) fullDisk = (await advance(Math.min(i, 361), i === 361)).disk;
    assert.equal(sm.metrics().samples.length, 361, 'setup: buffer should be full');

    const postFull = await advance(361, false);
    assert.equal(postFull.disk, fullDisk, 'disk must keep a one-minute cadence after the buffer fills');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    Date.now = realNow;
  }
});
