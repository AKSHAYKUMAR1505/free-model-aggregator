import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, probeProvider, RATINGS_SCHEMA } from './lib/providers.ts';

const provider = { id: 'demo', name: 'demo', wire: 'gemini', auth: 'none', base: '/demo', key_env: '', key: '' };

test('catalog pricing distinguishes confirmed zero, nonzero and unknown prices', async (t) => {
  const cases = [
    ['zero', { prompt: '0', completion: 0 }, true],
    ['nonzero', { prompt: '0', completion: '0.01' }, false],
    ['mixed', { prompt: 1, completion: null }, false],
    ['partial', { prompt: '0', completion: null }, null],
    ['blank', { prompt: 0, completion: ' ' }, null],
    ['malformed', { prompt: 0, completion: 'unknown' }, null],
    ['boolean', { prompt: 0, completion: false }, null],
    ['empty', {}, null],
    ['absent', undefined, null],
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    models: cases.map(([id, pricing]) => ({ name: 'models/' + id, pricing })),
  }));

  const probe = await probeProvider('https://example.invalid', provider);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(probe.ok, true);
  assert.deepEqual(probe.models.map(({ id, free }) => [id, free]), cases.map(([id, , expected]) => [id, expected]));

  const catalog = buildCatalog('https://example.invalid', [probe], null);
  assert.deepEqual(catalog.providers[0].models.filter(model => model.free).map(model => model.id), ['zero']);
});

test('explicit catalog and rating free flags still override pricing inference', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [
    { name: 'models/explicit-free', free: true, pricing: { prompt: 1, completion: null } },
    { name: 'models/explicit-paid', free: false, pricing: { prompt: 0, completion: 0 } },
    { name: 'models/unknown', pricing: { prompt: 0, completion: null } },
    { name: 'models/zero', pricing: { prompt: '0', completion: 0 } },
  ] }));

  const probe = await probeProvider('https://example.invalid', provider);
  assert.equal(probe.ok, true);
  const rating = (model, free) => ({
    provider: provider.id, model, free, rating_milli: 0, context_length: null,
    tools: false, vision: false, json: false,
  });
  const ratings = {
    schema: RATINGS_SCHEMA, ratings: [rating('unknown', true), rating('zero', false)], best: [],
  };
  const catalog = buildCatalog('https://example.invalid', [probe], ratings);
  assert.deepEqual(catalog.providers[0].models.map(({ id, free }) => [id, free]), [
    ['explicit-free', true], ['explicit-paid', false], ['unknown', true], ['zero', false],
  ]);
});
