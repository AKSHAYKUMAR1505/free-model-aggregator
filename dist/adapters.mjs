// Multi-provider adapter registry (opt-in, zero dependencies, pure ESM).

export const PROVIDERS = Object.freeze({
  ollama: Object.freeze({
    id: 'ollama',
    name: 'Ollama',
    base: 'http://127.0.0.1:11434/v1',
    wire: 'openai',
    local: true,
    keyEnv: null,
    freeOnly: false,
  }),
  lmstudio: Object.freeze({
    id: 'lmstudio',
    name: 'LM Studio',
    base: 'http://127.0.0.1:1234/v1',
    wire: 'openai',
    local: true,
    keyEnv: null,
    freeOnly: false,
  }),
  openrouter: Object.freeze({
    id: 'openrouter',
    name: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    wire: 'openai',
    local: false,
    keyEnv: 'OPENROUTER_API_KEY',
    freeOnly: true,
  }),
  groq: Object.freeze({
    id: 'groq',
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    wire: 'openai',
    local: false,
    keyEnv: 'GROQ_API_KEY',
    freeOnly: false,
  }),
  cerebras: Object.freeze({
    id: 'cerebras',
    name: 'Cerebras',
    base: 'https://api.cerebras.ai/v1',
    wire: 'openai',
    local: false,
    keyEnv: 'CEREBRAS_API_KEY',
    freeOnly: false,
  }),
  mistral: Object.freeze({
    id: 'mistral',
    name: 'Mistral',
    base: 'https://api.mistral.ai/v1',
    wire: 'openai',
    local: false,
    keyEnv: 'MISTRAL_API_KEY',
    freeOnly: false,
  }),
  gemini: Object.freeze({
    id: 'gemini',
    name: 'Gemini',
    base: 'https://generativelanguage.googleapis.com',
    wire: 'gemini',
    local: false,
    keyEnv: 'GEMINI_API_KEY',
    freeOnly: false,
  }),
});

export const listProviderIds = () => Object.keys(PROVIDERS);

export const isCloudOllama = (model) => typeof model === 'string' && /(:cloud|-cloud)$/.test(model);

export const isZeroPrice = (value) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number(value) === 0;

const hasCapability = (values, capability) => (Array.isArray(values) ? values.includes(capability) : null);

const positiveContext = (value) => (Number.isFinite(value) && value > 0 ? value : null);

const isFreeOpenRouterSlug = (model) => {
  if (typeof model !== 'string' || !model.endsWith(':free')) return false;
  const prefix = model.slice(0, -5);
  return prefix.length > 0 && !prefix.endsWith('/');
};

function getProvider(source) {
  if (typeof source !== 'string' || !Object.hasOwn(PROVIDERS, source)) {
    throw new Error(`Unknown provider. Expected one of: ${listProviderIds().join(', ')}.`);
  }
  return PROVIDERS[source];
}

function redact(message, key) {
  const text = String(message ?? 'Request failed');
  return key ? text.replaceAll(key, '[redacted]') : text;
}

export function parseModelId(fullId) {
  if (typeof fullId !== 'string') throw new Error('Invalid model ID: expected "provider/model".');
  const slash = fullId.indexOf('/');
  if (slash <= 0) throw new Error('Invalid model ID: expected "provider/model".');
  const source = fullId.slice(0, slash);
  const model = fullId.slice(slash + 1);
  const provider = getProvider(source);
  if (!model || /\s/.test(model)) throw new Error('Invalid model ID: model name must be non-empty with no whitespace.');
  if (source === 'ollama' && isCloudOllama(model)) {
    throw new Error('Choose a local Ollama model (cloud tags are excluded).');
  }
  if (provider.freeOnly && !isFreeOpenRouterSlug(model)) {
    throw new Error('Use an explicit OpenRouter :free model with a non-empty slug.');
  }
  return { source, model, id: source + '/' + model };
}

export function providerKey(source, env = process.env) {
  const provider = getProvider(source);
  if (!provider.keyEnv) return '';
  const value = env?.[provider.keyEnv];
  return typeof value === 'string' ? value.trim() : '';
}

export function providerStatus(env = process.env) {
  return listProviderIds().map((id) => {
    const p = PROVIDERS[id];
    return {
      id: p.id,
      name: p.name,
      wire: p.wire,
      local: p.local,
      keyEnv: p.keyEnv,
      configured: p.local || Boolean(providerKey(id, env)),
      base: p.base,
    };
  });
}

export function providerHeaders(source, env = process.env) {
  const provider = getProvider(source);
  const headers = { 'Content-Type': 'application/json' };
  const key = providerKey(source, env);
  if (key) {
    if (provider.wire === 'gemini') headers['x-goog-api-key'] = key;
    else headers.Authorization = 'Bearer ' + key;
  }
  return headers;
}

export function providerModelsUrl(source) {
  const provider = getProvider(source);
  return provider.wire === 'gemini' ? provider.base + '/v1beta/models' : provider.base + '/models';
}

export function providerChatUrl(source, model, stream = false) {
  const provider = getProvider(source);
  if (provider.wire === 'gemini') {
    if (typeof model !== 'string' || !model || /\s/.test(model)) {
      throw new Error('Invalid Gemini model ID.');
    }
    const action = stream ? ':streamGenerateContent?alt=sse' : ':generateContent';
    return provider.base + '/v1beta/models/' + encodeURIComponent(model) + action;
  }
  return provider.base + '/chat/completions';
}

const MAX_GEMINI_PAGES = 100;

async function catalogPage(source, url, { request, env, signal }) {
  const key = providerKey(source, env);
  let res;
  try {
    signal.throwIfAborted();
    res = await request(url, {
      method: 'GET',
      headers: providerHeaders(source, env),
      redirect: 'error',
      signal,
    });
  } catch (err) {
    throw new Error(`${source} catalog request failed: ${redact(err?.message ?? err, key)}`);
  }

  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new Error(`${source} catalog HTTP ${res.status}`);
  }

  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(`${source} catalog returned malformed JSON`);
  }

  if (!body || typeof body !== 'object') {
    throw new Error(`${source} catalog malformed model list`);
  }
  if (body.error) {
    throw new Error(`${source} catalog returned an error envelope`);
  }
  return body;
}

export async function discoverModels(source, { request = fetch, env = process.env, timeout = 12000 } = {}) {
  const provider = getProvider(source);
  const url = providerModelsUrl(source);
  const options = { request, env, signal: AbortSignal.timeout(timeout) };
  let body = await catalogPage(source, url, options);

  if (provider.wire === 'gemini') {
    const models = [];
    const seen = new Set();
    const endpoint = new URL(url);
    for (let page = 1; ; page++) {
      if (!Array.isArray(body.models)) throw new Error(`${source} catalog malformed model list`);
      for (const model of body.models) models.push(model);
      const token = body.nextPageToken;
      if (token === undefined || token === '') break;
      if (typeof token !== 'string') throw new Error(`${source} catalog expected a string nextPageToken`);
      if (seen.has(token)) throw new Error(`${source} catalog repeated nextPageToken`);
      if (page >= MAX_GEMINI_PAGES) throw new Error(`${source} catalog exceeded page limit`);
      seen.add(token);
      endpoint.searchParams.set('pageToken', token);
      body = await catalogPage(source, endpoint.href, options);
    }
    return models
      .map((m) => {
        if (typeof m?.name !== 'string') return null;
        const id = m.name.replace(/^models\//, '');
        if (!id || /\s/.test(id)) return null;
        return {
          model: `${source}/${id}`,
          context: positiveContext(m.inputTokenLimit ?? m.context_length),
          tools: hasCapability(m.supported_parameters, 'tools'),
          vision: hasCapability(m.architecture?.input_modalities, 'image'),
        };
      })
      .filter(Boolean)
      .sort((a, b) => (b.context ?? 0) - (a.context ?? 0));
  }

  if (!Array.isArray(body.data)) throw new Error(`${source} catalog malformed model list`);
  return body.data
    .filter((m) => {
      if (typeof m?.id !== 'string' || !m.id || /\s/.test(m.id)) return false;
      if (source === 'ollama') return !isCloudOllama(m.id);
      if (provider.freeOnly) {
        return (
          isFreeOpenRouterSlug(m.id) &&
          isZeroPrice(m.pricing?.prompt) &&
          isZeroPrice(m.pricing?.completion)
        );
      }
      return true;
    })
    .map((m) => ({
      model: `${source}/${m.id}`,
      context: positiveContext(m.context_length),
      tools: hasCapability(m.supported_parameters, 'tools'),
      vision: hasCapability(m.architecture?.input_modalities, 'image'),
    }))
    .sort((a, b) => (b.context ?? 0) - (a.context ?? 0));
}
