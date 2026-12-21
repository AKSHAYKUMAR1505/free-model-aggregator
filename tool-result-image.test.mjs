import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anthropicToOpenAI } from './lib/wire.ts';

const text = { type: 'text', text: 'chart attached' };
const image = { type: 'image', source: { type: 'url', url: 'https://example.invalid/chart.png' } };

function convert(content, ...tail) {
  return anthropicToOpenAI({ messages: [
    { role: 'user', content: 'Read the chart' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'chart', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content }, ...tail] },
  ] }, 'demo').messages;
}

test('rejects images inside tool results without fetching or disclosing them', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected fetch'));
  const inline = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'YWJj' } };
  for (const content of [[text, image], [image, text], [image], [inline]]) {
    assert.throws(() => convert(content), (error) => {
      assert.match(error.message, /tool_result.*image/i);
      assert.doesNotMatch(error.message, /example\.invalid|YWJj|chart attached/);
      return true;
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('keeps text results and a separate user image in their original roles', () => {
  assert.equal(convert('plain')[2].content, 'plain');
  assert.deepEqual(convert([text, text], image).slice(2), [
    { role: 'tool', tool_call_id: 't', content: 'chart attached\nchart attached' },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: image.source.url } }] },
  ]);
});
