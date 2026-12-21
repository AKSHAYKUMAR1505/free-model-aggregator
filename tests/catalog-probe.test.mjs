import assert from 'node:assert/strict';
import test from 'node:test';
import { probeProvider } from '../lib/providers.ts';

const geminiProvider = { id: 'demo-gemini', name: 'Demo', wire: 'gemini', auth: 'none', base: '/demo', key_env: '', key: '' };
const openaiProvider = { id: 'demo-openai', name: 'Demo', wire: 'openai', auth: 'none', base: '/demo', key_env: '', key: '' };

test('probeProvider fails on malformed catalogs and error envelopes while preserving valid empty lists', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // Malformed Gemini `models` string -> failure
    globalThis.fetch = async () => Response.json({ models: 'unavailable' });
    const badGemini = await probeProvider('https://example.invalid', geminiProvider);
    assert.equal(badGemini.ok, false);
    assert.deepEqual(badGemini.models, []);
    assert.match(badGemini.error ?? '', /models/);

    // Malformed OpenAI `data` object -> failure
    globalThis.fetch = async () => Response.json({ data: { oops: true } });
    const badOpenAI = await probeProvider('https://example.invalid', openaiProvider);
    assert.equal(badOpenAI.ok, false);
    assert.deepEqual(badOpenAI.models, []);
    assert.match(badOpenAI.error ?? '', /data/);

    // Error envelope even with 200 -> failure
    globalThis.fetch = async () => Response.json({ error: { message: 'rate limited' } });
    const errEnv = await probeProvider('https://example.invalid', openaiProvider);
    assert.equal(errEnv.ok, false);
    assert.match(errEnv.error ?? '', /error envelope/);

    // Valid empty arrays -> ok: true, models: []
    globalThis.fetch = async () => Response.json({ models: [] });
    const emptyGemini = await probeProvider('https://example.invalid', geminiProvider);
    assert.equal(emptyGemini.ok, true);
    assert.deepEqual(emptyGemini.models, []);
    assert.equal(emptyGemini.error, null);

    globalThis.fetch = async () => Response.json({ data: [] });
    const emptyOpenAI = await probeProvider('https://example.invalid', openaiProvider);
    assert.equal(emptyOpenAI.ok, true);
    assert.deepEqual(emptyOpenAI.models, []);
    assert.equal(emptyOpenAI.error, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
