import { writeFileSync } from 'node:fs';

const URL = 'https://openrouter.ai/api/v1/models';

const isZeroPrice = (value) =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number(value) === 0;

const isFreeOpenRouterSlug = (id) => {
  if (typeof id !== 'string' || !id.endsWith(':free')) return false;
  const prefix = id.slice(0, -5);
  return prefix.length > 0 && !prefix.endsWith('/');
};

const res = await fetch(URL, {
  method: 'GET',
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
});
if (!res.ok) throw new Error(`OpenRouter catalog HTTP ${res.status}`);

const body = await res.json();
if (!Array.isArray(body?.data)) throw new Error('OpenRouter catalog malformed model list');

const models = body.data
  .filter(
    (m) =>
      isFreeOpenRouterSlug(m?.id) &&
      isZeroPrice(m?.pricing?.prompt) &&
      isZeroPrice(m?.pricing?.completion),
  )
  .map((m) => ({
    id: `openrouter/${m.id}`,
    provider: 'openrouter',
    name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : m.id,
    context: Number.isFinite(m.context_length) && m.context_length > 0 ? m.context_length : null,
    tools: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : false,
    vision: Array.isArray(m.architecture?.input_modalities)
      ? m.architecture.input_modalities.includes('image')
      : false,
  }))
  .sort((a, b) => (b.context ?? 0) - (a.context ?? 0) || a.id.localeCompare(b.id));

const updated = new Date().toISOString().slice(0, 10);
const out = [
  '// Auto-generated daily from OpenRouter public :free catalog by scripts/update-free-models.mjs',
  '// Keeps docs/index.html strictly offline (default-src \'self\'; connect-src \'none\').',
  `export const FREE_MODELS_UPDATED = ${JSON.stringify(updated)};`,
  `export const FREE_MODELS = ${JSON.stringify(models, null, 2)};`,
  '',
].join('\n');

writeFileSync('docs/free-models.mjs', out, 'utf8');
console.log(`Updated docs/free-models.mjs with ${models.length} OpenRouter :free models (${updated}).`);
