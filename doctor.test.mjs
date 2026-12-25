import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDoctor, runDoctor } from './doctor.mjs';
import { createStateStore } from './state.mjs';

const SECRET_OR = 'sk-or-v1-SUPER-SECRET-OPENROUTER-KEY-12345';
const SECRET_GM = 'AIzaSySUPER-SECRET-GEMINI-KEY-67890';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

test('runDoctor skips unconfigured remote providers and checks local/configured providers', async () => {
  const calls = [];
  const request = async (url) => {
    calls.push(String(url));
    if (String(url).includes('127.0.0.1:11434')) {
      return jsonResponse({ data: [{ id: 'llama3.2:3b', context_length: 8192 }] });
    }
    if (String(url).includes('openrouter.ai')) {
      return jsonResponse({
        data: [
          {
            id: 'meta/llama-free:free',
            context_length: 16384,
            pricing: { prompt: '0', completion: '0' }
          }
        ]
      });
    }
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return jsonResponse({ models: [{ name: 'models/gemini-2.0-flash', inputTokenLimit: 100000 }] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const store = createStateStore({ now: () => 1_000 });
  const env = { OPENROUTER_API_KEY: SECRET_OR, GEMINI_API_KEY: SECRET_GM };
  const report = await runDoctor({
    sources: ['ollama', 'lmstudio', 'openrouter', 'groq', 'gemini'],
    request,
    env,
    store
  });

  // Groq is unconfigured -> must not trigger a network call.
  assert.equal(calls.some((u) => u.includes('groq.com')), false);

  const byId = new Map(report.map((r) => [r.id, r]));
  assert.equal(byId.get('ollama').reachable, true);
  assert.equal(byId.get('ollama').modelCount, 1);
  assert.equal(byId.get('ollama').status, 'ok');
  assert.equal(typeof byId.get('ollama').latencyMs, 'number');

  assert.equal(byId.get('groq').configured, false);
  assert.equal(byId.get('groq').reachable, false);
  assert.equal(byId.get('groq').status, 'unconfigured');

  assert.equal(byId.get('openrouter').reachable, true);
  assert.equal(byId.get('openrouter').modelCount, 1);

  assert.equal(byId.get('gemini').reachable, true);
  assert.equal(byId.get('gemini').modelCount, 1);

  assert.equal(byId.get('lmstudio').reachable, false);
  assert.equal(byId.get('lmstudio').status, 'down');

  // Verify latencies were recorded in the store.
  const snap = store.snapshot();
  assert.equal(snap.latency.ollama.samples, 1);
  assert.equal(snap.latency.openrouter.samples, 1);
  assert.equal(snap.latency.gemini.samples, 1);
  assert.ok(snap.errors.lmstudio);

  const formatted = formatDoctor(report);
  assert.match(formatted, /OK/);
  assert.match(formatted, /SKIP \(no key\)/);
  assert.match(formatted, /DOWN/);
  assert.equal(formatted.includes(SECRET_OR), false);
  assert.equal(formatted.includes(SECRET_GM), false);
});

test('runDoctor reports cooldown status and never leaks secrets inside error messages', async () => {
  const nowMs = Date.now();
  const store = createStateStore({ now: () => nowMs });
  store.recordCooldown('openrouter', 25_000, 'rate_limit');

  const request = async () => {
    throw new Error(`upstream failed with Authorization: Bearer ${SECRET_OR} and key ${SECRET_GM}`);
  };

  const env = { OPENROUTER_API_KEY: SECRET_OR, GEMINI_API_KEY: SECRET_GM };
  const report = await runDoctor({
    sources: ['openrouter', 'gemini'],
    request,
    env,
    store
  });

  const byId = new Map(report.map((r) => [r.id, r]));
  assert.equal(byId.get('openrouter').coolingDown, true);
  assert.equal(byId.get('openrouter').cooldownUntil, nowMs + 25_000);
  assert.equal(byId.get('openrouter').status, 'cooldown');
  assert.equal(byId.get('openrouter').error.includes(SECRET_OR), false);
  assert.equal(byId.get('openrouter').error.includes(SECRET_GM), false);

  assert.equal(byId.get('gemini').status, 'down');
  assert.equal(byId.get('gemini').error.includes(SECRET_OR), false);
  assert.equal(byId.get('gemini').error.includes(SECRET_GM), false);

  const formatted = formatDoctor(report);
  assert.match(formatted, /COOLDOWN/);
  assert.match(formatted, /DOWN/);
  assert.equal(formatted.includes(SECRET_OR), false);
  assert.equal(formatted.includes(SECRET_GM), false);
  assert.equal(JSON.stringify(report).includes(SECRET_OR), false);
  assert.equal(JSON.stringify(report).includes(SECRET_GM), false);
});

test('runDoctor handles unknown providers gracefully and formatDoctor handles empty reports', async () => {
  const report = await runDoctor({ sources: ['nonexistent'], request: async () => jsonResponse({}) });
  assert.equal(report.length, 1);
  assert.equal(report[0].reachable, false);
  assert.equal(report[0].status, 'down');
  assert.match(report[0].error, /Unknown provider/);
  assert.equal(formatDoctor([]), 'No providers checked.');
});

test('runDoctor redacts x-goog-api-key headers and key= query values even when not in env', async () => {
  const echoed = 'AIzaSyECHOED-KEY-NOT-IN-ENV-424242';
  const request = async () => {
    throw new Error(`upstream echoed x-goog-api-key: ${echoed} and ?key=${echoed}&alt=json`);
  };
  const report = await runDoctor({ sources: ['gemini'], request, env: { GEMINI_API_KEY: SECRET_GM } });
  const error = report.find((r) => r.id === 'gemini').error;
  assert.equal(error.includes(echoed), false);
  assert.match(error, /x-goog-api-key: \[redacted\]/);
  assert.match(error, /\?key=\[redacted\]&alt=json/);
  assert.equal(JSON.stringify(report).includes(echoed), false);
});
