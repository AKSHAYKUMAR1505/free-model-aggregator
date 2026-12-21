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
test('Gemini matches parallel results by call ID, not response order', () => {
  const result = run('openai-to-gemini', {messages:[
    {role:'assistant', tool_calls:[
      {id:'call_1', type:'function', function:{name:'weather', arguments:'{}'}},
      {id:'call_2', type:'function', function:{name:'time', arguments:'{}'}},
    ]},
    {role:'tool', tool_call_id:'call_2', content:'12:00'},
    {role:'tool', tool_call_id:'call_1', content:'sunny'},
  ]});
  assert.equal(result.status,0,result.stderr);
  const [, second, first] = JSON.parse(result.stdout).contents;
  assert.deepEqual(second.parts[0].functionResponse, {name:'time', response:{result:'12:00'}});
  assert.deepEqual(first.parts[0].functionResponse, {name:'weather', response:{result:'sunny'}});
});
test('Gemini retains the fallback for unknown or missing call IDs', () => {
  const result = run('openai-to-gemini', {messages:[
    {role:'tool', tool_call_id:'unknown', content:'one'},
    {role:'tool', content:'two'},
  ]});
  assert.equal(result.status,0,result.stderr);
  const names = JSON.parse(result.stdout).contents.map(m => m.parts[0].functionResponse.name);
  assert.deepEqual(names,['unknown','tool']);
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

test('single stop string and stop array survive both OpenAI conversions', () => {
  const singleAnthropic = run('openai-to-anthropic', {...chat, stop: 'END'});
  assert.equal(singleAnthropic.status, 0, singleAnthropic.stderr);
  assert.deepEqual(JSON.parse(singleAnthropic.stdout).stop_sequences, ['END']);

  const singleGemini = run('openai-to-gemini', {...chat, stop: 'END'});
  assert.equal(singleGemini.status, 0, singleGemini.stderr);
  assert.deepEqual(JSON.parse(singleGemini.stdout).generationConfig.stopSequences, ['END']);

  const arrAnthropic = run('openai-to-anthropic', {...chat, stop: ['END', 'DONE']});
  assert.equal(arrAnthropic.status, 0, arrAnthropic.stderr);
  assert.deepEqual(JSON.parse(arrAnthropic.stdout).stop_sequences, ['END', 'DONE']);

  const arrGemini = run('openai-to-gemini', {...chat, stop: ['END', 'DONE']});
  assert.equal(arrGemini.status, 0, arrGemini.stderr);
  assert.deepEqual(JSON.parse(arrGemini.stdout).generationConfig.stopSequences, ['END', 'DONE']);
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

for (const [route, getLimit, omittedLimit] of [
  ['openai-to-anthropic', output => output.max_tokens, 8192],
  ['openai-to-gemini', output => output.generationConfig?.maxOutputTokens, undefined],
  ['anthropic-to-openai', output => output.max_tokens, undefined],
]) {
  test(route + ' rejects invalid max_tokens without emitting a request', () => {
    for (const limit of [-2, 0, 1.5, '42', null, Number.MAX_SAFE_INTEGER + 1]) {
      const result = run(route, {messages:[user], max_tokens:limit});
      assert.equal(result.status, 1, JSON.stringify(limit));
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /max_tokens/);
    }
  });

  test(route + ' accepts a positive or omitted max_tokens', () => {
    const positive = run(route, {messages:[user], max_tokens:42});
    assert.equal(positive.status, 0, positive.stderr);
    assert.equal(getLimit(JSON.parse(positive.stdout)), 42);

    const omitted = run(route, {messages:[user]});
    assert.equal(omitted.status, 0, omitted.stderr);
    assert.equal(getLimit(JSON.parse(omitted.stdout)), omittedLimit);
  });
}
