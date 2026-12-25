import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDERS,
  listProviderIds,
  isCloudOllama,
  isZeroPrice,
  parseModelId,
  providerKey,
  providerStatus,
  providerHeaders,
  providerModelsUrl,
  providerChatUrl,
  discoverModels,
} from './adapters.mjs';

test('PROVIDERS registry is frozen and lists all 7 expected providers', () => {
  assert.equal(Object.isFrozen(PROVIDERS), true);
  assert.deepEqual(listProviderIds(), [
    'ollama',
    'lmstudio',
    'openrouter',
    'groq',
    'cerebras',
    'mistral',
    'gemini',
  ]);
  for (const id of listProviderIds()) {
    assert.equal(Object.isFrozen(PROVIDERS[id]), true);
    assert.equal(PROVIDERS[id].id, id);
  }
  assert.equal(PROVIDERS.ollama.local, true);
  assert.equal(PROVIDERS.ollama.keyEnv, null);
  assert.equal(PROVIDERS.lmstudio.local, true);
  assert.equal(PROVIDERS.lmstudio.keyEnv, null);
  assert.equal(PROVIDERS.openrouter.freeOnly, true);
  assert.equal(PROVIDERS.openrouter.keyEnv, 'OPENROUTER_API_KEY');
  assert.equal(PROVIDERS.groq.keyEnv, 'GROQ_API_KEY');
  assert.equal(PROVIDERS.cerebras.keyEnv, 'CEREBRAS_API_KEY');
  assert.equal(PROVIDERS.mistral.keyEnv, 'MISTRAL_API_KEY');
  assert.equal(PROVIDERS.gemini.wire, 'gemini');
  assert.equal(PROVIDERS.gemini.keyEnv, 'GEMINI_API_KEY');
});

test('isCloudOllama rejects only :cloud and -cloud suffixes', () => {
  assert.equal(isCloudOllama('llama3:cloud'), true);
  assert.equal(isCloudOllama('qwen2.5-cloud'), true);
  assert.equal(isCloudOllama('llama3:latest'), false);
  assert.equal(isCloudOllama('my-cloud-model:7b'), false);
  assert.equal(isCloudOllama('cloud:7b'), false);
  assert.equal(isCloudOllama(''), false);
  assert.equal(isCloudOllama(null), false);
});

test('isZeroPrice accepts only numeric zero or numeric-zero strings', () => {
  assert.equal(isZeroPrice(0), true);
  assert.equal(isZeroPrice(-0), true);
  assert.equal(isZeroPrice('0'), true);
  assert.equal(isZeroPrice('0.0'), true);
  assert.equal(isZeroPrice(' 0.000000 '), true);

  for (const bad of [0.0001, '0.01', 1, '', '   ', 'NaN', 'free', null, undefined, false, true, {}, []]) {
    assert.equal(isZeroPrice(bad), false, `expected false for ${String(bad)}`);
  }
});

test('parseModelId validates provider, whitespace, Ollama cloud, and OpenRouter :free rules', () => {
  assert.deepEqual(parseModelId('ollama/llama3.2:latest'), {
    source: 'ollama',
    model: 'llama3.2:latest',
    id: 'ollama/llama3.2:latest',
  });
  assert.deepEqual(parseModelId('openrouter/meta-llama/llama-3.3-70b-instruct:free'), {
    source: 'openrouter',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    id: 'openrouter/meta-llama/llama-3.3-70b-instruct:free',
  });
  assert.deepEqual(parseModelId('gemini/gemini-2.5-flash'), {
    source: 'gemini',
    model: 'gemini-2.5-flash',
    id: 'gemini/gemini-2.5-flash',
  });
  assert.deepEqual(parseModelId('lmstudio/qwen2.5-coder'), {
    source: 'lmstudio',
    model: 'qwen2.5-coder',
    id: 'lmstudio/qwen2.5-coder',
  });
  assert.deepEqual(parseModelId('groq/llama-3.3-70b-versatile'), {
    source: 'groq',
    model: 'llama-3.3-70b-versatile',
    id: 'groq/llama-3.3-70b-versatile',
  });
  assert.deepEqual(parseModelId('cerebras/llama-3.3-70b'), {
    source: 'cerebras',
    model: 'llama-3.3-70b',
    id: 'cerebras/llama-3.3-70b',
  });
  assert.deepEqual(parseModelId('mistral/mistral-small-latest'), {
    source: 'mistral',
    model: 'mistral-small-latest',
    id: 'mistral/mistral-small-latest',
  });

  const invalid = [
    '',
    null,
    123,
    'ollama',
    '/llama3',
    'ollama/',
    'ollama/   ',
    'ollama/has space',
    'ollama/llama3:cloud',
    'ollama/llama3-cloud',
    'openrouter/:free',
    'openrouter/vendor/:free',
    'openrouter/meta-llama/llama-3.3-70b-instruct',
    'unknown/model',
    '__proto__/model',
    'toString/model',
  ];
  for (const id of invalid) {
    assert.throws(() => parseModelId(id), Error, `expected throw for ${String(id)}`);
  }
});

test('providerKey, providerStatus, and providerHeaders handle secrets safely', () => {
  const env = {
    OPENROUTER_API_KEY: '  or-secret-xyz  ',
    GEMINI_API_KEY: 'gem-secret-abc',
    GROQ_API_KEY: '   ',
  };
  assert.equal(providerKey('ollama', env), '');
  assert.equal(providerKey('lmstudio', env), '');
  assert.equal(providerKey('openrouter', env), 'or-secret-xyz');
  assert.equal(providerKey('gemini', env), 'gem-secret-abc');
  assert.equal(providerKey('groq', env), '');
  assert.equal(providerKey('mistral', env), '');
  assert.throws(() => providerKey('nonexistent', env), /Unknown provider/);

  const status = providerStatus(env);
  assert.equal(status.length, 7);
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes('or-secret-xyz'));
  assert.ok(!serialized.includes('gem-secret-abc'));

  const byId = Object.fromEntries(status.map((s) => [s.id, s]));
  assert.equal(byId.ollama.configured, true);
  assert.equal(byId.lmstudio.configured, true);
  assert.equal(byId.openrouter.configured, true);
  assert.equal(byId.gemini.configured, true);
  assert.equal(byId.groq.configured, false);
  assert.equal(byId.cerebras.configured, false);
  assert.equal(byId.mistral.configured, false);

  assert.deepEqual(providerHeaders('ollama', env), { 'Content-Type': 'application/json' });
  assert.deepEqual(providerHeaders('groq', env), { 'Content-Type': 'application/json' });
  assert.deepEqual(providerHeaders('openrouter', env), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer or-secret-xyz',
  });
  assert.deepEqual(providerHeaders('gemini', env), {
    'Content-Type': 'application/json',
    'x-goog-api-key': 'gem-secret-abc',
  });
});

test('providerModelsUrl and providerChatUrl format OpenAI and Gemini wires', () => {
  assert.equal(providerModelsUrl('ollama'), 'http://127.0.0.1:11434/v1/models');
  assert.equal(providerModelsUrl('lmstudio'), 'http://127.0.0.1:1234/v1/models');
  assert.equal(providerModelsUrl('openrouter'), 'https://openrouter.ai/api/v1/models');
  assert.equal(providerModelsUrl('groq'), 'https://api.groq.com/openai/v1/models');
  assert.equal(providerModelsUrl('cerebras'), 'https://api.cerebras.ai/v1/models');
  assert.equal(providerModelsUrl('mistral'), 'https://api.mistral.ai/v1/models');
  assert.equal(providerModelsUrl('gemini'), 'https://generativelanguage.googleapis.com/v1beta/models');

  assert.equal(providerChatUrl('ollama', 'llama3'), 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(providerChatUrl('groq', 'llama3', true), 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(
    providerChatUrl('gemini', 'gemini-2.5-flash', false),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
  );
  assert.equal(
    providerChatUrl('gemini', 'models/special', true),
    'https://generativelanguage.googleapis.com/v1beta/models/models%2Fspecial:streamGenerateContent?alt=sse'
  );
  assert.throws(() => providerChatUrl('gemini', ''), /Invalid Gemini model/);
  assert.throws(() => providerModelsUrl('bad'), /Unknown provider/);
});

test('discoverModels filters Ollama cloud tags, sorts by context, and passes redirect error', async () => {
  let seenUrl;
  let seenOpts;
  const models = await discoverModels('ollama', {
    request: async (url, opts) => {
      seenUrl = url;
      seenOpts = opts;
      return Response.json({
        data: [
          { id: 'small', context_length: 4096, supported_parameters: ['tools'] },
          { id: 'cloud-a:cloud', context_length: 128000 },
          { id: 'cloud-b-cloud', context_length: 128000 },
          { id: 'big', context_length: 32768, architecture: { input_modalities: ['text', 'image'] } },
          { id: 'unknown-ctx', context_length: -1, supported_parameters: 'invalid' },
        ],
      });
    },
  });

  assert.equal(seenUrl, 'http://127.0.0.1:11434/v1/models');
  assert.equal(seenOpts.redirect, 'error');
  assert.ok(seenOpts.signal instanceof AbortSignal);
  assert.deepEqual(models, [
    { model: 'ollama/big', context: 32768, tools: null, vision: true },
    { model: 'ollama/small', context: 4096, tools: true, vision: null },
    { model: 'ollama/unknown-ctx', context: null, tools: null, vision: null },
  ]);
});

test('discoverModels enforces OpenRouter free-only and zero pricing rules', async () => {
  let authHeader;
  const models = await discoverModels('openrouter', {
    env: { OPENROUTER_API_KEY: 'sk-test-secret' },
    request: async (_url, opts) => {
      authHeader = opts.headers.Authorization;
      return Response.json({
        data: [
          { id: 'a/free-ok:free', pricing: { prompt: '0', completion: '0.0' }, context_length: 8192 },
          { id: 'b/free-num:free', pricing: { prompt: 0, completion: 0 }, context_length: 16384 },
          { id: ':free', pricing: { prompt: '0', completion: '0' }, context_length: 99999 },
          { id: 'vendor/:free', pricing: { prompt: '0', completion: '0' }, context_length: 99999 },
          { id: 'c/paid:free', pricing: { prompt: '0', completion: '0.01' }, context_length: 99999 },
          { id: 'd/blank:free', pricing: { prompt: '0', completion: ' ' }, context_length: 99999 },
          { id: 'e/no-tag', pricing: { prompt: '0', completion: '0' }, context_length: 99999 },
        ],
      });
    },
  });

  assert.equal(authHeader, 'Bearer sk-test-secret');
  assert.deepEqual(models.map((m) => m.model), [
    'openrouter/b/free-num:free',
    'openrouter/a/free-ok:free',
  ]);
});

test('discoverModels parses Gemini models endpoint, strips models/ prefix, and uses x-goog-api-key', async () => {
  let seenUrl;
  let seenHeaders;
  const models = await discoverModels('gemini', {
    env: { GEMINI_API_KEY: 'gem-secret-123' },
    request: async (url, opts) => {
      seenUrl = url;
      seenHeaders = opts.headers;
      return Response.json({
        models: [
          { name: 'models/gemini-2.0-flash', inputTokenLimit: 100000 },
          { name: 'models/gemini-2.5-pro', inputTokenLimit: 1048576 },
          { name: 'gemini-custom', inputTokenLimit: 0 },
          { name: 42 },
        ],
      });
    },
  });

  assert.equal(seenUrl, 'https://generativelanguage.googleapis.com/v1beta/models');
  assert.equal(seenHeaders['x-goog-api-key'], 'gem-secret-123');
  assert.equal(seenHeaders.Authorization, undefined);
  assert.deepEqual(models, [
    { model: 'gemini/gemini-2.5-pro', context: 1048576, tools: null, vision: null },
    { model: 'gemini/gemini-2.0-flash', context: 100000, tools: null, vision: null },
    { model: 'gemini/gemini-custom', context: null, tools: null, vision: null },
  ]);
});

test('Gemini discovery follows encoded page tokens and sorts the entire catalog', async () => {
  const calls = [];
  const pages = [
    { models: [{ name: 'models/small', inputTokenLimit: 100 }], nextPageToken: 'a+/=&b' },
    { models: [], nextPageToken: 'last' },
    { models: [{ name: 'models/large', inputTokenLimit: 500 }], nextPageToken: '' },
  ];
  const models = await discoverModels('gemini', {
    env: { GEMINI_API_KEY: 'synthetic' },
    request: async (url, options) => {
      calls.push({ url, options });
      return Response.json(pages.shift());
    },
  });
  const base = providerModelsUrl('gemini');
  assert.deepEqual(calls.map((call) => call.url), [base, base + '?pageToken=a%2B%2F%3D%26b', base + '?pageToken=last']);
  for (const { options } of calls) {
    assert.equal(options.headers['x-goog-api-key'], 'synthetic');
    assert.equal(options.redirect, 'error');
    assert.equal(options.signal, calls[0].options.signal);
  }
  assert.deepEqual(models.map((m) => m.model), ['gemini/large', 'gemini/small']);
});

test('Gemini discovery rejects cyclic and unbounded pagination without another request', async () => {
  for (const [tokens, expected] of [
    [['a', 'b', 'a'], /repeated nextPageToken/],
    [Array.from({ length: 100 }, (_, i) => String(i)), /page limit/],
  ]) {
    let calls = 0;
    await assert.rejects(discoverModels('gemini', {
      env: {},
      request: async () => Response.json({ models: [], nextPageToken: tokens[calls++] }),
    }), expected);
    assert.equal(calls, tokens.length);
  }
});

test('Gemini discovery rejects a malformed continuation instead of returning partial results', async () => {
  for (const [body, expected] of [
    [{ models: [], nextPageToken: 42 }, /string nextPageToken/],
    [{ models: null }, /malformed model list/],
    [{ error: { message: 'failure' } }, /error envelope/],
  ]) {
    const pages = [{ models: [{ name: 'models/first' }], nextPageToken: 'second' }, body];
    await assert.rejects(discoverModels('gemini', {
      env: {},
      request: async () => Response.json(pages.shift()),
    }), expected);
  }
});

test('discoverModels handles HTTP errors, malformed JSON, error envelopes, and redacts keys', async () => {
  const secret = 'super-secret-token-999';
  const env = { GROQ_API_KEY: secret };

  await assert.rejects(
    () => discoverModels('groq', { env, request: async () => new Response('nope ' + secret, { status: 401 }) }),
    (err) => {
      assert.match(err.message, /groq catalog HTTP 401/);
      assert.ok(!err.message.includes(secret));
      return true;
    }
  );

  await assert.rejects(
    () => discoverModels('groq', { env, request: async () => new Response('{bad json', { status: 200 }) }),
    /malformed JSON/
  );

  await assert.rejects(
    () => discoverModels('groq', { env, request: async () => Response.json({ data: 'not-an-array' }) }),
    /malformed model list/
  );

  await assert.rejects(
    () => discoverModels('groq', { env, request: async () => Response.json({ data: [], error: { message: secret } }) }),
    (err) => {
      assert.match(err.message, /error envelope/);
      assert.ok(!err.message.includes(secret));
      return true;
    }
  );

  await assert.rejects(
    () => discoverModels('groq', { env, request: async () => { throw new Error('boom ' + secret); } }),
    (err) => {
      assert.match(err.message, /\[redacted\]/);
      assert.ok(!err.message.includes(secret));
      return true;
    }
  );

  await assert.rejects(
    () => discoverModels('gemini', { env: { GEMINI_API_KEY: secret }, request: async () => Response.json({ models: null }) }),
    /malformed model list/
  );
});
