import { createServer } from 'node:http';
import {
  PROVIDERS,
  parseModelId,
  providerChatUrl,
  providerHeaders,
  providerKey,
  providerStatus,
} from './adapters.mjs';

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const DEFAULT_COOLDOWN_MS = 60000;
const MIN_COOLDOWN_MS = 1000;

async function loadWire() {
  try {
    return await import('./wire.mjs');
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    return await import('./dist/wire.mjs');
  }
}

const {
  anthropicError,
  anthropicEventsFromOpenAI,
  anthropicModelList,
  anthropicToOpenAI,
  geminiSSEToOpenAI,
  geminiToOpenAIResponse,
  openAIError,
  openAIModelList,
  openAIToAnthropic,
  openAIToGeminiRequest,
  sseTextStream,
} = await loadWire();

function makeHttpError(message, status, code = null) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function redactSecrets(text, env) {
  let out = String(text ?? '');
  for (const id of Object.keys(PROVIDERS)) {
    const key = providerKey(id, env);
    if (key.length >= 4 && out.includes(key)) out = out.replaceAll(key, '[REDACTED]');
  }
  return out;
}

function isCooling(store, blocked, source, id, nowMs) {
  if ((blocked.get(source) ?? 0) > nowMs) return true;
  if (store?.isCoolingDown?.(source)) return true;
  if (store?.isCoolingDown?.(id)) return true;
  return false;
}

function normalizeStatusCode(code) {
  return typeof code !== 'object' && /^[1-5]\d\d$/.test(code) ? Number(code) : 0;
}

/** Parse a Retry-After header (integer seconds or HTTP date) into cooldown ms. */
export function parseRetryAfter(headerValue, nowMs = Date.now()) {
  if (headerValue === null || headerValue === undefined) return DEFAULT_COOLDOWN_MS;
  const raw = String(headerValue).trim();
  if (raw === '') return DEFAULT_COOLDOWN_MS;
  if (/^\d+$/.test(raw)) return Math.max(Number(raw) * 1000, MIN_COOLDOWN_MS);
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_COOLDOWN_MS;
  return Math.max(parsed - nowMs, MIN_COOLDOWN_MS);
}

/** Build a canonical OpenAI Chat Completions request body for the target upstream model. */
function toCanonicalRequest(payload, model, clientApi, isStream) {
  const base = clientApi === 'anthropic'
    ? anthropicToOpenAI(payload, model)
    : { ...payload, model };

  if (isStream) {
    base.stream = true;
    base.stream_options = base.stream_options && typeof base.stream_options === 'object'
      ? { ...base.stream_options, include_usage: true }
      : { include_usage: true };
  } else {
    base.stream = false;
    delete base.stream_options;
  }
  return base;
}

/** Create a streaming + tool-calling + vision multi-provider failover router. */
export function createProxyRouter({
  request = fetch,
  env = process.env,
  store = null,
  timeout = 30000,
  now = Date.now,
} = {}) {
  const blocked = new Map();

  return async function route(
    models,
    payload,
    { clientApi = 'openai', clientModel = '', stream = false, signal } = {},
  ) {
    if (!Array.isArray(models) || models.length === 0) {
      throw makeHttpError('Provide at least one model ID.', 400, 'no_models');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw makeHttpError('Expected a JSON object request payload.', 400, 'invalid_request');
    }
    if (clientApi !== 'openai' && clientApi !== 'anthropic') {
      throw makeHttpError(`Unsupported client API: ${clientApi}`, 400, 'invalid_client_api');
    }

    const plan = [...new Set(models)].map((rawId) => {
      let parsed;
      try {
        parsed = parseModelId(rawId);
      } catch (err) {
        throw makeHttpError(err?.message || 'Invalid model ID.', 400, 'invalid_model');
      }
      const provider = PROVIDERS[parsed.source];
      if (!provider.local && !providerKey(parsed.source, env)) {
        throw makeHttpError(
          `Missing API key for ${parsed.source} (${provider.keyEnv}).`,
          400,
          'missing_api_key',
        );
      }
      return { ...parsed, provider };
    });

    const isStream = Boolean(stream || payload.stream === true);
    const attempts = [];

    const recordCooldown = (source, id, headerValue, reason) => {
      const ms = parseRetryAfter(headerValue, now());
      const until = now() + ms;
      blocked.set(source, Math.max(until, blocked.get(source) ?? 0));
      store?.recordCooldown?.(source, ms, reason);
      store?.recordError?.(id, reason);
      store?.flush?.();
    };

    const handleRefusal = (source, id, kind, status, retryAfterHeader) => {
      const reason = `${source}${kind}${status || 'without a valid code'}`;
      if (status === 429) {
        recordCooldown(source, id, retryAfterHeader, reason);
        attempts.push(reason);
        return;
      }
      if (status === 408 || status >= 500) {
        store?.recordError?.(id, reason);
        attempts.push(reason);
        return;
      }
      throw makeHttpError(
        redactSecrets(reason, env),
        status >= 400 && status < 600 ? status : 502,
        status === 401 || status === 403 ? 'authentication_error' : 'upstream_error',
      );
    };

    for (const { source, model, id, provider } of plan) {
      if (isCooling(store, blocked, source, id, now())) {
        attempts.push(`${source} cooling down`);
        continue;
      }

      const canonical = toCanonicalRequest(payload, model, clientApi, isStream);
      const upstreamBody = provider.wire === 'gemini'
        ? openAIToGeminiRequest(canonical, model)
        : canonical;
      const url = providerChatUrl(source, model, isStream);
      const headers = providerHeaders(source, env);
      const reqSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
        : AbortSignal.timeout(timeout);

      const startedAt = performance.now();
      let res;
      try {
        res = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify(upstreamBody),
          signal: reqSignal,
        });
      } catch {
        if (signal?.aborted) throw makeHttpError('Request aborted.', 499, 'aborted');
        store?.recordError?.(id, 'network failure');
        attempts.push(`${source} network failure`);
        continue;
      }

      if (!res.ok) {
        void res.body?.cancel?.().catch(() => {});
        handleRefusal(source, id, ' HTTP ', res.status, res.headers?.get?.('retry-after'));
        continue;
      }

      const outModel = clientModel || id;

      if (isStream) {
        if (!res.body) {
          store?.recordError?.(id, 'unreadable answer');
          attempts.push(`${source} unreadable answer`);
          continue;
        }
        const elapsed = Math.max(0, performance.now() - startedAt);
        store?.recordLatency?.(id, elapsed);
        store?.recordLatency?.(source, elapsed);
        store?.flush?.();

        const openAIStream = provider.wire === 'gemini'
          ? sseTextStream(geminiSSEToOpenAI(res.body, outModel))
          : res.body;
        const outStream = clientApi === 'anthropic'
          ? sseTextStream(anthropicEventsFromOpenAI(openAIStream, outModel))
          : openAIStream;

        return { source, model, wire: provider.wire, status: 200, stream: outStream, attempts };
      }

      let data;
      try {
        data = await res.json();
      } catch {
        store?.recordError?.(id, 'unreadable answer');
        attempts.push(`${source} unreadable answer`);
        continue;
      }

      let openAIResp;
      if (provider.wire === 'gemini') {
        if (data?.error) {
          const status = normalizeStatusCode(data.error.code);
          handleRefusal(source, id, ' error ', status, res.headers?.get?.('retry-after'));
          continue;
        }
        openAIResp = geminiToOpenAIResponse(data, outModel);
        if (openAIResp?.choices?.[0]?.finish_reason === 'content_filter') {
          throw makeHttpError('Provider declined the request.', 422, 'content_filter');
        }
      } else {
        const choice = data?.choices?.[0];
        if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') {
          throw makeHttpError('Provider declined the request.', 422, 'content_filter');
        }
        const error = data?.error || choice?.error || (choice?.finish_reason === 'error' && {});
        if (error) {
          const status = normalizeStatusCode(error.code);
          handleRefusal(source, id, ' error ', status, res.headers?.get?.('retry-after'));
          continue;
        }
        openAIResp = data;
      }

      const elapsed = Math.max(0, performance.now() - startedAt);
      store?.recordLatency?.(id, elapsed);
      store?.recordLatency?.(source, elapsed);
      store?.flush?.();

      const body = clientApi === 'anthropic'
        ? openAIToAnthropic(openAIResp, outModel)
        : openAIResp;

      return { source, model, wire: provider.wire, status: 200, body, attempts };
    }

    throw makeHttpError(
      redactSecrets(`No model answered: ${attempts.join(', ')}`, env),
      502,
      'all_providers_failed',
    );
  };
}

function buildServedModels(modelIds) {
  return modelIds.map((id) => {
    const slash = id.indexOf('/');
    const provider = slash === -1 ? 'unknown' : id.slice(0, slash);
    const name = slash === -1 ? id : id.slice(slash + 1);
    return { id, provider, display_name: name || id };
  });
}

function selectModels(clientModel, configured) {
  const requested = typeof clientModel === 'string' ? clientModel.trim() : '';
  if (requested && requested.toLowerCase() !== 'auto') {
    try {
      const parsed = parseModelId(requested);
      return [parsed.id, ...configured.filter((m) => m !== parsed.id)];
    } catch {
      // Unknown alias: fall through to configured model list order.
    }
  }
  return [...configured];
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw makeHttpError('Request body too large.', 413, 'payload_too_large');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw makeHttpError('Request body too large.', 413, 'payload_too_large');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) {
    throw makeHttpError('Expected a JSON request body.', 400, 'invalid_json');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw makeHttpError('Invalid JSON request body.', 400, 'invalid_json');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw makeHttpError('Expected a JSON object request body.', 400, 'invalid_json');
  }
  return parsed;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendError(res, err, clientApi, env) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
    ? err.status
    : 500;
  const code = typeof err?.code === 'string' ? err.code : 'proxy_error';
  const message = redactSecrets(err?.message || 'Internal proxy error.', env);
  const payload = clientApi === 'anthropic'
    ? anthropicError(code, message)
    : openAIError(message, code, code);
  const headers = status === 413 ? { Connection: 'close' } : {};
  if (!res.headersSent) sendJson(res, status, payload, headers);
  else res.end();
}

/** Create the local loopback HTTP proxy server (`fma serve`). */
export function createProxyServer({
  host = '127.0.0.1',
  port = 4141,
  models = [],
  request = fetch,
  env = process.env,
  store = null,
  timeout = 30000,
} = {}) {
  const configuredModels = [...new Set(models.filter((m) => typeof m === 'string' && m.trim() !== '').map((m) => m.trim()))];
  const servedModels = buildServedModels(configuredModels);
  const route = createProxyRouter({ request, env, store, timeout });
  let boundUrl = `http://${host}:${port}`;

  const server = createServer(async (req, res) => {
    const method = req.method || 'GET';
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const isAnthropicHeader = req.headers['x-api-key'] !== undefined;

    if (method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        host,
        models: configuredModels,
        providers: providerStatus(env),
      });
      return;
    }

    if (method === 'GET' && url.pathname === '/v1/models') {
      const list = isAnthropicHeader
        ? anthropicModelList(servedModels)
        : openAIModelList(servedModels);
      sendJson(res, 200, list);
      return;
    }

    const isChat = method === 'POST' && url.pathname === '/v1/chat/completions';
    const isMessages = method === 'POST' && url.pathname === '/v1/messages';

    if (!isChat && !isMessages) {
      const clientApi = isAnthropicHeader ? 'anthropic' : 'openai';
      sendError(res, makeHttpError(`Not found: ${method} ${url.pathname}`, 404, 'not_found'), clientApi, env);
      return;
    }

    const clientApi = isMessages ? 'anthropic' : 'openai';
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    try {
      const body = await readJsonBody(req);
      const clientModel = typeof body.model === 'string' ? body.model : '';
      const selected = selectModels(clientModel, configuredModels);
      const isStream = body.stream === true;
      const result = await route(selected, body, {
        clientApi,
        clientModel,
        stream: isStream,
        signal: controller.signal,
      });

      const metaHeaders = {
        'X-FMA-Provider': result.source,
        'X-FMA-Model': result.model,
      };

      if (!isStream) {
        sendJson(res, 200, result.body, metaHeaders);
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        ...metaHeaders,
      });

      const reader = result.stream.getReader();
      try {
        for (;;) {
          if (controller.signal.aborted || res.destroyed) {
            await reader.cancel().catch(() => {});
            break;
          }
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length > 0) res.write(value);
        }
      } finally {
        reader.releaseLock();
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      sendError(res, err, clientApi, env);
    } finally {
      res.off('close', onClose);
    }
  });

  async function listen() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    const actualHost = typeof addr === 'object' && addr ? addr.address : host;
    const displayHost = actualHost.includes(':') ? `[${actualHost}]` : actualHost;
    boundUrl = `http://${displayHost}:${actualPort}`;
    return { host: actualHost, port: actualPort, url: boundUrl };
  }

  async function close() {
    store?.flush?.();
    if (!server.listening) return;
    server.closeAllConnections?.();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  return {
    server,
    listen,
    close,
    get url() {
      return boundUrl;
    },
  };
}
