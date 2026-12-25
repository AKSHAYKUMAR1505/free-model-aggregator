import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('registry/providers.json is valid, safe, and has no embedded secrets', () => {
  const raw = readFileSync('registry/providers.json', 'utf8');
  const data = JSON.parse(raw);

  assert.equal(data.version, 1);
  assert.ok(Array.isArray(data.providers) && data.providers.length >= 7);
  assert.ok(Array.isArray(data.offers) && data.offers.length >= 1);

  const seen = new Set();
  for (const p of data.providers) {
    assert.ok(typeof p.id === 'string' && /^[a-z0-9-]+$/.test(p.id), `bad id: ${p.id}`);
    assert.equal(seen.has(p.id), false, `duplicate provider id: ${p.id}`);
    seen.add(p.id);
    assert.ok(['local', 'cloud'].includes(p.type));
    assert.ok(['openai', 'anthropic', 'gemini'].includes(p.wire));
    assert.ok(p.base.startsWith('https://') || p.base.startsWith('http://127.0.0.1:'));
    assert.ok(p.signupUrl.startsWith('https://'));
    if (p.keyEnv !== null) {
      assert.match(p.keyEnv, /^[A-Z][A-Z0-9_]*$/);
    }
    for (const forbidden of ['apiKey', 'api_key', 'token', 'secret']) {
      assert.equal(forbidden in p, false, `forbidden secret field ${forbidden} in ${p.id}`);
    }
  }

  for (const o of data.offers) {
    assert.ok(typeof o.provider === 'string' && o.provider.length > 0);
    assert.ok(typeof o.badge === 'string' && o.badge.length > 0);
    assert.ok(typeof o.summary === 'string' && o.summary.length > 0);
    assert.ok(o.url.startsWith('https://'));
    assert.match(o.verified, /^\d{4}-\d{2}-\d{2}$/);
  }
});
