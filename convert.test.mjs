import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function run(route, input) {
  return spawnSync(process.execPath, ['convert.ts', route, 'target'], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8'
  });
}
const user = {role:'user', content:'Hi 🌍'};
const system = {role:'system', content:'Be brief'};
const chat = {messages:[system,user]};
test('OpenAI to Anthropic and back preserves system text and Unicode', () => {
  const result = run('openai-to-anthropic',chat);
  assert.equal(result.status,0,result.stderr);
  const request = JSON.parse(result.stdout);
  assert.equal(request.model,'target');
  assert.equal(request.system,system.content);
  const back = run('anthropic-to-openai',request);
  assert.equal(back.status,0,back.stderr);
  assert.deepEqual(JSON.parse(back.stdout).messages,chat.messages);
});
test('Gemini receives user text', () => {
  const result = run('openai-to-gemini',chat);
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).contents[0].parts[0].text,user.content);
});
for (const [name,route,input] of [
  ['unknown route','bogus',chat],
  ['invalid JSON','openai-to-gemini','{"secret":'],
  ['empty messages','openai-to-anthropic',{messages:[]}],
  ['unsupported role','anthropic-to-openai',chat]
]) test(name, () => {
  const result = run(route,input);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.doesNotMatch(result.stderr,/secret/);
});

test('completion limit survives both OpenAI conversions', () => {
  const input = {...chat, max_completion_tokens:42};
  const anthropic = run('openai-to-anthropic',input);
  const gemini = run('openai-to-gemini',input);
  assert.equal(JSON.parse(anthropic.stdout).max_tokens,42);
  assert.equal(JSON.parse(gemini.stdout).generationConfig.maxOutputTokens,42);
});
test('conflicting limits fail without emitting a request', () => {
  const result = run('openai-to-anthropic',{...chat,max_tokens:2,max_completion_tokens:3});
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
});

test('openai-to-gemini rejects remote image URLs without leaking them and keeps data URLs', () => {
  const remoteUrl = 'https://example.org/secret-path.png';
  const remote = run('openai-to-gemini', {
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: remoteUrl } }] }],
  });
  assert.equal(remote.status, 1);
  assert.equal(remote.stdout, '');
  assert.doesNotMatch(remote.stderr, /secret-path|example\.org/);

  const mixed = run('openai-to-gemini', {
    messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: remoteUrl } }] }],
  });
  assert.equal(mixed.status, 1);
  assert.equal(mixed.stdout, '');

  const inline = run('openai-to-gemini', {
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] }],
  });
  assert.equal(inline.status, 0, inline.stderr);
  assert.equal(JSON.parse(inline.stdout).contents[0].parts[0].inlineData.mimeType, 'image/png');
});
