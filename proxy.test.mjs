import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyRouter, createProxyServer, parseRetryAfter } from './proxy.mjs';
import { createStateStore } from './state.mjs';

function sseResponse(frames) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(enc.encode(frame));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function withTempStore(fn, now = Date.now) {
  const dir = mkdtempSync(join(tmpdir(), 'fma-proxy-test-'));
  const filePath = join(dir, 'state.json');
  const store = createStateStore({ path: filePath, now });
  return Promise.resolve()
    .then(() => fn({ store, filePath }))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}

async function withServer(options, fn) {
  const proxy = createProxyServer({ host: '127.0.0.1', port: 0, ...options });
  const info = await proxy.listen();
  try {
    return await fn({ proxy, ...info });
  } finally {
    await proxy.close();
  }
}

test('parseRetryAfter handles seconds, HTTP dates, minimums, and defaults', () => {
  const base = 1_700_000_000_000;
  assert.equal(parseRetryAfter('12', base), 12000);
  assert.equal(parseRetryAfter('0', base), 1000);
  assert.equal(parseRetryAfter(' 5 ', base), 5000);
  const futureDate = new Date(base + 15000).toUTCString();
  assert.equal(parseRetryAfter(futureDate, base), 15000);
  const pastDate = new Date(base - 5000).toUTCString();
  assert.equal(parseRetryAfter(pastDate, base), 1000);
  assert.equal(parseRetryAfter(null, base), 60000);
  assert.equal(parseRetryAfter('', base), 60000);
  assert.equal(parseRetryAfter('not-a-date', base), 60000);
});

test('GET /health never leaks secret keys', async () => {
  const env = {
    OPENROUTER_API_KEY: 'sk-or-super-secret-value-12345',
    GEMINI_API_KEY: 'AIzaSy-super-secret-gemini-67890',
  };
  await withServer(
    { models: ['ollama/llama3', 'openrouter/meta-llama/llama-3:free'], env },
    async ({ url }) => {
      const res = await fetch(`${url}/health`);
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.equal(raw.includes(env.OPENROUTER_API_KEY), false);
      assert.equal(raw.includes(env.GEMINI_API_KEY), false);
      const body = JSON.parse(raw);
      assert.equal(body.ok, true);
      assert.equal(body.host, '127.0.0.1');
      assert.deepEqual(body.models, ['ollama/llama3', 'openrouter/meta-llama/llama-3:free']);
      const or = body.providers.find((p) => p.id === 'openrouter');
      const gm = body.providers.find((p) => p.id === 'gemini');
      assert.equal(or.configured, true);
      assert.equal(gm.configured, true);
    },
  );
});

test('GET /v1/models returns OpenAI shape and Anthropic shape with x-api-key', async () => {
  const models = ['ollama/llama3', 'gemini/gemini-2.5-flash'];
  await withServer({ models }, async ({ url }) => {
    const oai = await fetch(`${url}/v1/models`);
    assert.equal(oai.status, 200);
    const oaiBody = await oai.json();
    assert.equal(oaiBody.object, 'list');
    assert.deepEqual(oaiBody.data.map((m) => m.id), models);

    const ant = await fetch(`${url}/v1/models`, { headers: { 'x-api-key': 'local-dummy' } });
    assert.equal(ant.status, 200);
    const antBody = await ant.json();
    assert.equal(antBody.has_more, false);
    assert.deepEqual(antBody.data.map((m) => m.type), ['model', 'model']);
    assert.deepEqual(antBody.data.map((m) => m.id), models);
  });
});

test('POST /v1/chat/completions preserves tools and image_url vision parts', async () => {
  let captured;
  const payload = {
    model: 'auto',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe and check weather' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        ],
      },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Get weather',
          parameters: { type: 'object', properties: { city: { type: 'string' } } },
        },
      },
    ],
    tool_choice: 'auto',
    parallel_tool_calls: false,
    temperature: 0.2,
    max_tokens: 128,
  };

  await withServer(
    {
      models: ['ollama/llava'],
      request: async (reqUrl, init) => {
        captured = { url: reqUrl, body: JSON.parse(init.body) };
        return Response.json({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        });
      },
    },
    async ({ url }) => {
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-fma-provider'), 'ollama');
      const data = await res.json();
      assert.equal(data.choices[0].message.tool_calls[0].function.name, 'get_weather');
      assert.deepEqual(captured.body.tools, payload.tools);
      assert.equal(captured.body.tool_choice, 'auto');
      assert.equal(captured.body.parallel_tool_calls, false);
      assert.deepEqual(captured.body.messages[0].content[1], payload.messages[0].content[1]);
      assert.equal(captured.body.model, 'llava');
    },
  );
});

test('POST /v1/chat/completions stream: true emits SSE chunks ending with [DONE]', async () => {
  let capturedBody;
  await withServer(
    {
      models: ['ollama/llama3'],
      request: async (_url, init) => {
        capturedBody = JSON.parse(init.body);
        return sseResponse([
          'data: {"id":"1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"Hi "},"finish_reason":null}]}\n\n',
          'data: {"id":"1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"there"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]);
      },
    },
    async ({ url }) => {
      const res = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
      const text = await res.text();
      assert.equal(capturedBody.stream, true);
      assert.deepEqual(capturedBody.stream_options, { include_usage: true });
      assert.ok(text.includes('Hi '));
      assert.ok(text.includes('there'));
      assert.ok(text.includes('data: [DONE]'));
    },
  );
});

test('429 failover with Retry-After falls back and persists cooldown in store', async () => {
  const fixedNow = 1_700_000_000_000;
  await withTempStore(async ({ store, filePath }) => {
    const calls = [];
    const env = { GROQ_API_KEY: 'gsk_secret_test_key' };
    await withServer(
      {
        models: ['ollama/llama3', 'groq/llama-3.1-8b-instant'],
        env,
        store,
        request: async (reqUrl) => {
          calls.push(reqUrl);
          if (reqUrl.includes('127.0.0.1:11434')) {
            return new Response('rate limited', {
              status: 429,
              headers: { 'Retry-After': '45' },
            });
          }
          return Response.json({
            id: 'chatcmpl-groq',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: 'from groq' }, finish_reason: 'stop' }],
          });
        },
      },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.choices[0].message.content, 'from groq');
        assert.equal(res.headers.get('x-fma-provider'), 'groq');
        assert.equal(calls.length, 2);
        assert.equal(store.isCoolingDown('ollama'), true);
        assert.equal(store.cooldownUntil('ollama'), fixedNow + 45000);

        const saved = JSON.parse(readFileSync(filePath, 'utf8'));
        assert.equal(saved.cooldowns.ollama.until, fixedNow + 45000);
        assert.equal(JSON.stringify(saved).includes(env.GROQ_API_KEY), false);

        // Second call skips cooling-down ollama directly.
        const res2 = await fetch(`${url}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'again' }] }),
        });
        assert.equal(res2.status, 200);
        assert.equal(calls.length, 3);
        assert.ok(calls[2].includes('api.groq.com'));
      },
    );
  }, () => fixedNow);
});

test('POST /v1/chat/completions routes to Gemini upstream wire (JSON and SSE)', async () => {
  const env = { GEMINI_API_KEY: 'AIza-test-key' };
  const calls = [];
  await withServer(
    {
      models: ['gemini/gemini-2.5-flash'],
      env,
      request: async (reqUrl, init) => {
        calls.push({ url: reqUrl, headers: init.headers, body: JSON.parse(init.body) });
        if (reqUrl.includes('streamGenerateContent')) {
          return sseResponse([
            'data: {"candidates":[{"content":{"parts":[{"text":"Hello "}]}}]}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"text":"Gemini"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2,"totalTokenCount":7}}\n\n',
          ]);
        }
        return Response.json({
          responseId: 'resp-1',
          candidates: [
            {
              content: { parts: [{ text: 'Gemini JSON reply' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 3, totalTokenCount: 7 },
        });
      },
    },
    async ({ url }) => {
      const jsonRes = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini/gemini-2.5-flash',
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });
      assert.equal(jsonRes.status, 200);
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.object, 'chat.completion');
      assert.equal(jsonBody.choices[0].message.content, 'Gemini JSON reply');
      assert.equal(jsonBody.usage.total_tokens, 7);
      assert.equal(calls[0].headers['x-goog-api-key'], env.GEMINI_API_KEY);
      assert.ok(calls[0].url.includes(':generateContent'));
      assert.deepEqual(calls[0].body.contents[0].parts, [{ text: 'ping' }]);

      const sseRes = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'auto',
          stream: true,
          messages: [{ role: 'user', content: 'stream' }],
        }),
      });
      assert.equal(sseRes.status, 200);
      const sseText = await sseRes.text();
      assert.ok(calls[1].url.includes(':streamGenerateContent?alt=sse'));
      assert.ok(sseText.includes('"content":"Hello "'));
      assert.ok(sseText.includes('"content":"Gemini"'));
      assert.ok(sseText.includes('"total_tokens":7'));
      assert.ok(sseText.includes('data: [DONE]'));
    },
  );
});

test('POST /v1/messages converts Anthropic client to OpenAI/Gemini upstream and back (JSON + SSE)', async () => {
  const env = { GEMINI_API_KEY: 'AIza-test-anthropic' };
  await withServer(
    {
      models: ['ollama/llama3', 'gemini/gemini-2.5-flash'],
      env,
      request: async (reqUrl) => {
        if (reqUrl.includes('generativelanguage.googleapis.com')) {
          if (reqUrl.includes('streamGenerateContent')) {
            return sseResponse([
              'data: {"candidates":[{"content":{"parts":[{"text":"Streamed "}]}}]}\n\n',
              'data: {"candidates":[{"content":{"parts":[{"text":"answer"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":2,"totalTokenCount":10}}\n\n',
            ]);
          }
          return Response.json({
            responseId: 'g-1',
            candidates: [{ content: { parts: [{ text: 'From Gemini' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2, totalTokenCount: 8 },
          });
        }
        return Response.json({
          id: 'oai-1',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'From Ollama' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
        });
      },
    },
    async ({ url }) => {
      // Non-streaming Anthropic -> OpenAI wire
      const r1 = await fetch(`${url}/v1/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'dummy' },
        body: JSON.stringify({
          model: 'auto',
          max_tokens: 64,
          system: 'Be brief',
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      assert.equal(r1.status, 200);
      const b1 = await r1.json();
      assert.equal(b1.type, 'message');
      assert.equal(b1.role, 'assistant');
      assert.equal(b1.content[0].text, 'From Ollama');
      assert.equal(b1.stop_reason, 'end_turn');
      assert.deepEqual(b1.usage, { input_tokens: 5, output_tokens: 3 });

      // Non-streaming Anthropic -> Gemini wire
      const r2 = await fetch(`${url}/v1/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'dummy' },
        body: JSON.stringify({
          model: 'gemini/gemini-2.5-flash',
          max_tokens: 64,
          messages: [{ role: 'user', content: 'hi gemini' }],
        }),
      });
      assert.equal(r2.status, 200);
      const b2 = await r2.json();
      assert.equal(b2.content[0].text, 'From Gemini');
      assert.equal(b2.model, 'gemini/gemini-2.5-flash');

      // Streaming Anthropic -> Gemini wire -> Anthropic SSE events
      const r3 = await fetch(`${url}/v1/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': 'dummy' },
        body: JSON.stringify({
          model: 'gemini/gemini-2.5-flash',
          stream: true,
          max_tokens: 64,
          messages: [{ role: 'user', content: 'stream gemini' }],
        }),
      });
      assert.equal(r3.status, 200);
      const sse = await r3.text();
      assert.ok(sse.includes('event: message_start'));
      assert.ok(sse.includes('event: content_block_delta'));
      assert.ok(sse.includes('Streamed '));
      assert.ok(sse.includes('answer'));
      assert.ok(sse.includes('event: message_delta'));
      assert.ok(sse.includes('event: message_stop'));
    },
  );
});

test('rejects oversized body (413), invalid JSON (400), 401 without secret leak, content_filter, and unknown routes (404)', async () => {
  const secret = 'gsk_ultra_secret_never_leak_99999';
  const env = { GROQ_API_KEY: secret };
  let calls = 0;

  await withServer(
    {
      models: ['groq/llama-3.1-8b-instant', 'ollama/llama3'],
      env,
      request: async () => {
        calls += 1;
        return new Response(`Unauthorized: ${secret}`, { status: 401 });
      },
    },
    async ({ url }) => {
      const tooBig = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'x'.repeat(4 * 1024 * 1024 + 100) }] }),
      });
      assert.equal(tooBig.status, 413);

      const badJson = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not valid json',
      });
      assert.equal(badJson.status, 400);

      const notFound = await fetch(`${url}/nope`);
      assert.equal(notFound.status, 404);

      const authFail = await fetch(`${url}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(authFail.status, 401);
      const authText = await authFail.text();
      assert.equal(authText.includes(secret), false);
      assert.equal(calls, 1); // Stopped on 401 without falling back to ollama.
    },
  );

  // content_filter stops immediately without failing over
  let filterCalls = 0;
  const route = createProxyRouter({
    request: async () => {
      filterCalls += 1;
      return Response.json({
        choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'content_filter' }],
      });
    },
  });
  await assert.rejects(
    route(['ollama/a', 'ollama/b'], { messages: [{ role: 'user', content: 'hi' }] }),
    /declined/,
  );
  assert.equal(filterCalls, 1);

  // Invalid model ID (e.g. Ollama :cloud tag) returns HTTP 400 instead of 500
  await withServer({ models: ['ollama/x:cloud'] }, async ({ url }) => {
    const badModel = await fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(badModel.status, 400);
  });
});

test('handles OpenRouter 200-with-error payloads and records cooldown on 429', async () => {
  let time = 1000;
  const env = { OPENROUTER_API_KEY: 'sk-or-test-key' };
  const calls = [];
  await withTempStore(async ({ store }) => {
    const route = createProxyRouter({
      env,
      store,
      now: () => time,
      request: async (reqUrl) => {
        calls.push(reqUrl);
        if (reqUrl.includes('openrouter.ai')) {
          return Response.json(
            { error: { code: 429, message: 'slow down' } },
            { headers: { 'Retry-After': '10' } },
          );
        }
        return Response.json({
          id: 'ok',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'fallback ok' }, finish_reason: 'stop' }],
        });
      },
    });
    const out = await route(
      ['openrouter/meta-llama/llama-3:free', 'ollama/llama3'],
      { messages: [{ role: 'user', content: 'hi' }] },
    );
    assert.equal(out.source, 'ollama');
    assert.deepEqual(out.attempts, ['openrouter error 429']);
    assert.equal(store.isCoolingDown('openrouter'), true);
    assert.equal(store.cooldownUntil('openrouter'), 11000);
    assert.equal(calls.length, 2);
  }, () => time);
});
