import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAIToAnthropic } from './lib/wire.ts';

function convert(content, refusal) {
  return openAIToAnthropic({
    choices: [{message: {role: 'assistant', content, refusal}, finish_reason: 'stop'}]
  }, 'demo');
}

test('a provider refusal remains visible even without answer text', () => {
  const result = convert(null, 'Unable to assist');
  assert.equal(result.stop_reason, 'refusal');
  assert.deepEqual(result.content, [{type: 'text', text: 'Unable to assist'}]);
});

test('preserves both parts of a mixed answer without duplicating identical text', () => {
  const result = convert('Context', 'Cannot continue');
  assert.equal(result.stop_reason, 'refusal');
  assert.deepEqual(result.content.map(block => block.text), ['Context', 'Cannot continue']);
  assert.deepEqual(convert('Same', 'Same').content, [{type: 'text', text: 'Same'}]);
});

test('empty refusal fields leave ordinary answers alone', () => {
  for (const refusal of [undefined, null, '', '  ']) {
    const result = convert('Hello', refusal);
    assert.equal(result.stop_reason, 'end_turn');
    assert.deepEqual(result.content, [{type: 'text', text: 'Hello'}]);
  }
});
