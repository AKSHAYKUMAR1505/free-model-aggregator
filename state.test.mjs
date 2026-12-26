import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStateStore, defaultStatePath, loadState, saveState } from './state.mjs';

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fma-state-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('defaultStatePath respects FMA_STATE_PATH, XDG_CACHE_HOME, LOCALAPPDATA, and homedir fallback', () => {
  assert.equal(defaultStatePath({ FMA_STATE_PATH: '  /custom/state.json  ' }), '/custom/state.json');
  assert.equal(
    defaultStatePath({ XDG_CACHE_HOME: '/xdg-cache' }),
    join('/xdg-cache', 'free-model-aggregator', 'state.json')
  );
  assert.equal(
    defaultStatePath({ LOCALAPPDATA: 'C:\\LocalAppData' }),
    join('C:\\LocalAppData', 'free-model-aggregator', 'state.json')
  );
  assert.equal(
    defaultStatePath({}),
    join(homedir(), '.cache', 'free-model-aggregator', 'state.json')
  );
});

test('loadState recovers cleanly from missing and corrupt JSON files', () => {
  withTempDir((dir) => {
    const missing = join(dir, 'does-not-exist.json');
    assert.deepEqual(loadState(missing), { version: 1, cooldowns: {}, latency: {}, ttft: {}, errors: {} });

    const corrupt = join(dir, 'corrupt.json');
    writeFileSync(corrupt, '{not valid json', 'utf8');
    assert.deepEqual(loadState(corrupt), { version: 1, cooldowns: {}, latency: {}, ttft: {}, errors: {} });

    const wrongShape = join(dir, 'array.json');
    writeFileSync(wrongShape, '["nope"]', 'utf8');
    assert.deepEqual(loadState(wrongShape), { version: 1, cooldowns: {}, latency: {}, ttft: {}, errors: {} });
  });
});

test('saveState creates parent dirs atomically and returns false when path is unwritable', () => {
  withTempDir((dir) => {
    const nested = join(dir, 'a', 'b', 'state.json');
    const ok = saveState(nested, {
      version: 1,
      cooldowns: { openrouter: { until: 5000, reason: 'rate_limit' } },
      latency: { ollama: { ewma: 12.34, samples: 2 } },
      errors: { groq: { reason: 'HTTP 503', at: 4000 } }
    });
    assert.equal(ok, true);
    const loaded = loadState(nested);
    assert.deepEqual(loaded, {
      version: 1,
      cooldowns: { openrouter: { until: 5000, reason: 'rate_limit' } },
      latency: { ollama: { ewma: 12.3, samples: 2 } },
      ttft: {},
      errors: { groq: { reason: 'HTTP 503', at: 4000 } }
    });

    // Using an existing file path as parent directory causes mkdir/write failure across OSes.
    const blocker = join(dir, 'file-blocker');
    writeFileSync(blocker, 'x', 'utf8');
    assert.equal(saveState(join(blocker, 'state.json'), {}), false);
    assert.equal(saveState('', {}), false);
  });
});

test('createStateStore round-trips persistence, monotonic cooldowns, EWMA latency, error truncation, and pruning', () => {
  withTempDir((dir) => {
    let clock = 10_000;
    const stateFile = join(dir, 'state.json');
    const store = createStateStore({ path: stateFile, now: () => clock });

    // Cooldown clamp to minimum 1000ms and monotonic non-shortening behavior.
    store.recordCooldown('openrouter', 200, 'short');
    assert.equal(store.cooldownUntil('openrouter'), 11_000);
    assert.equal(store.isCoolingDown('openrouter'), true);

    store.recordCooldown('openrouter', 30_000, 'rate_limit');
    assert.equal(store.cooldownUntil('openrouter'), 40_000);

    // Shorter overlapping cooldown must not shorten an existing cooldown.
    store.recordCooldown('openrouter', 5_000, 'late_shorter');
    assert.equal(store.cooldownUntil('openrouter'), 40_000);

    // EWMA: 0.7 * prev + 0.3 * ms rounded to 1 decimal.
    store.recordLatency('ollama', 100);
    store.recordLatency('ollama', 200);
    assert.deepEqual(store.snapshot().latency.ollama, { ewma: 130, samples: 2 });
    store.recordLatency('ollama', 143);
    // 0.7 * 130 + 0.3 * 143 = 91 + 42.9 = 133.9
    assert.deepEqual(store.snapshot().latency.ollama, { ewma: 133.9, samples: 3 });

    // Error truncation to 120 chars.
    const longReason = 'E'.repeat(200);
    store.recordError('gemini', longReason);
    assert.equal(store.snapshot().errors.gemini.reason.length, 120);
    assert.equal(store.snapshot().errors.gemini.at, 10_000);

    // Flush and reload in a fresh store.
    assert.equal(store.flush(), true);
    const reloaded = createStateStore({ path: stateFile, now: () => clock });
    assert.equal(reloaded.isCoolingDown('openrouter'), true);
    assert.equal(reloaded.cooldownUntil('openrouter'), 40_000);
    assert.deepEqual(reloaded.snapshot().latency.ollama, { ewma: 133.9, samples: 3 });

    // Verify expired cooldowns are pruned from snapshot.
    clock = 45_000;
    assert.equal(reloaded.isCoolingDown('openrouter'), false);
    assert.deepEqual(reloaded.snapshot().cooldowns, {});

    // Clear cooldown explicitly.
    reloaded.recordCooldown('groq', 10_000);
    assert.equal(reloaded.isCoolingDown('groq'), true);
    reloaded.clearCooldown('groq');
    assert.equal(reloaded.isCoolingDown('groq'), false);
    assert.equal(reloaded.cooldownUntil('groq'), 0);

    // Confirm raw persisted JSON contains no apiKey/prompt/authorization fields.
    const rawText = readFileSync(stateFile, 'utf8');
    assert.doesNotMatch(rawText, /api[-_]?key|authorization|prompt|bearer/i);
  });
});

test('in-memory store flush is a no-op returning false and rejects prototype keys', () => {
  const store = createStateStore({ now: () => 1_000 });
  store.recordCooldown('__proto__', 5_000);
  store.recordLatency('constructor', 10);
  store.recordError('prototype', 'bad');
  assert.deepEqual(store.snapshot(), { version: 1, cooldowns: {}, latency: {}, ttft: {}, errors: {} });
  assert.equal(store.flush(), false);
});

test('TTFT is persisted with its own EWMA and migrated from older state independently of latency', () => {
  withTempDir((dir) => {
    const path = join(dir, 'old.json');
    writeFileSync(path, JSON.stringify({ version: 1, latency: { ollama: { ewma: 200, samples: 1 } } }));
    const store = createStateStore({ path });
    assert.deepEqual(store.snapshot().ttft, {});
    store.recordTtft('ollama', 10);
    store.recordTtft('ollama', 20);
    store.recordTtft('ollama', -1);
    store.recordTtft('__proto__', 1);
    assert.deepEqual(store.snapshot().ttft, { ollama: { ewma: 13, samples: 2 } });
    assert.deepEqual(store.snapshot().latency, { ollama: { ewma: 200, samples: 1 } });
    assert.equal(store.flush(), true);
    assert.deepEqual(createStateStore({ path }).snapshot().ttft, { ollama: { ewma: 13, samples: 2 } });
  });
});
