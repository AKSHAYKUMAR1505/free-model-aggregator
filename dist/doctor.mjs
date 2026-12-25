import { performance } from 'node:perf_hooks';
import { discoverModels, listProviderIds, providerStatus } from './adapters.mjs';
import { createStateStore } from './state.mjs';

const MAX_ERROR_LENGTH = 160;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function collectSecrets(statuses, env) {
  const secrets = [];
  for (const meta of statuses) {
    if (!meta.keyEnv) continue;
    const val = typeof env?.[meta.keyEnv] === 'string' ? env[meta.keyEnv].trim() : '';
    if (val) secrets.push(val);
  }
  return secrets;
}

function sanitizeError(error, secrets) {
  let msg = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  for (const secret of secrets) {
    msg = msg.replaceAll(secret, '[redacted]');
  }
  msg = msg.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
  msg = msg.replace(/(x-goog-api-key\s*[:=]\s*)\S+/gi, '$1[redacted]');
  msg = msg.replace(/([?&]key=)[^&\s#'"]+/gi, '$1[redacted]');
  return msg.slice(0, MAX_ERROR_LENGTH);
}

export async function runDoctor({
  sources,
  request = fetch,
  env = process.env,
  store = createStateStore(),
  timeout = 5000
} = {}) {
  const statuses = providerStatus(env);
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const secrets = collectSecrets(statuses, env);
  const targets = Array.isArray(sources) && sources.length ? sources : listProviderIds();
  const results = [];

  for (const source of targets) {
    const meta = byId.get(source);
    const coolingDown = store?.isCoolingDown?.(source) ?? false;
    const cooldownUntil = store?.cooldownUntil?.(source) ?? 0;

    if (!meta) {
      results.push({
        id: String(source),
        name: String(source),
        local: false,
        wire: 'unknown',
        configured: false,
        reachable: false,
        modelCount: 0,
        latencyMs: null,
        coolingDown,
        cooldownUntil,
        status: 'down',
        error: sanitizeError(`Unknown provider: ${source}`, secrets)
      });
      continue;
    }

    if (!meta.local && !meta.configured) {
      results.push({
        id: meta.id,
        name: meta.name,
        local: meta.local,
        wire: meta.wire,
        configured: false,
        reachable: false,
        modelCount: 0,
        latencyMs: null,
        coolingDown,
        cooldownUntil,
        status: 'unconfigured',
        error: null
      });
      continue;
    }

    const start = performance.now();
    try {
      const models = await discoverModels(source, { request, env, timeout });
      const latencyMs = round1(Math.max(0, performance.now() - start));
      store?.recordLatency?.(source, latencyMs);
      results.push({
        id: meta.id,
        name: meta.name,
        local: meta.local,
        wire: meta.wire,
        configured: meta.configured,
        reachable: true,
        modelCount: Array.isArray(models) ? models.length : 0,
        latencyMs,
        coolingDown,
        cooldownUntil,
        status: coolingDown ? 'cooldown' : 'ok',
        error: null
      });
    } catch (err) {
      const latencyMs = round1(Math.max(0, performance.now() - start));
      const safeError = sanitizeError(err, secrets);
      store?.recordError?.(source, safeError);
      results.push({
        id: meta.id,
        name: meta.name,
        local: meta.local,
        wire: meta.wire,
        configured: meta.configured,
        reachable: false,
        modelCount: 0,
        latencyMs,
        coolingDown,
        cooldownUntil,
        status: coolingDown ? 'cooldown' : 'down',
        error: safeError
      });
    }
  }

  return results;
}

function statusLabel(entry) {
  if (entry.coolingDown || entry.status === 'cooldown') return 'COOLDOWN';
  if (entry.status === 'unconfigured' || (!entry.local && !entry.configured)) return 'SKIP (no key)';
  if (entry.reachable) return 'OK';
  return 'DOWN';
}

export function formatDoctor(report) {
  const rows = Array.isArray(report) ? report : [];
  if (!rows.length) return 'No providers checked.';

  const formatted = rows.map((entry) => {
    const label = statusLabel(entry);
    const models = entry.reachable ? `${entry.modelCount} models` : '-';
    const latency = typeof entry.latencyMs === 'number' ? `${entry.latencyMs}ms` : '-';
    let detail = '';
    if (entry.coolingDown && entry.cooldownUntil > 0) {
      const secs = Math.max(0, Math.ceil((entry.cooldownUntil - Date.now()) / 1000));
      detail = entry.error ? `cooldown ${secs}s; ${entry.error}` : `cooldown ${secs}s`;
    } else if (entry.error) {
      detail = entry.error;
    } else if (label === 'SKIP (no key)') {
      detail = 'missing API key';
    }
    return {
      id: entry.id,
      wire: entry.wire,
      label,
      models,
      latency,
      detail
    };
  });

  const wId = Math.max('PROVIDER'.length, ...formatted.map((r) => r.id.length));
  const wWire = Math.max('WIRE'.length, ...formatted.map((r) => r.wire.length));
  const wLabel = Math.max('STATUS'.length, ...formatted.map((r) => r.label.length));
  const wModels = Math.max('MODELS'.length, ...formatted.map((r) => r.models.length));
  const wLatency = Math.max('LATENCY'.length, ...formatted.map((r) => r.latency.length));

  const header = [
    'PROVIDER'.padEnd(wId),
    'WIRE'.padEnd(wWire),
    'STATUS'.padEnd(wLabel),
    'MODELS'.padEnd(wModels),
    'LATENCY'.padEnd(wLatency),
    'DETAIL'
  ].join('  ');

  const lines = formatted.map((r) => [
    r.id.padEnd(wId),
    r.wire.padEnd(wWire),
    r.label.padEnd(wLabel),
    r.models.padEnd(wModels),
    r.latency.padEnd(wLatency),
    r.detail
  ].join('  ').trimEnd());

  return [header, ...lines].join('\n');
}
