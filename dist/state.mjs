import { mkdirSync, readFileSync, renameSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const MIN_COOLDOWN_MS = 1000;
const MAX_REASON_LENGTH = 120;
const EWMA_ALPHA = 0.3;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function emptyState() {
  return { version: 1, cooldowns: {}, latency: {}, errors: {} };
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function sanitizeReason(reason, fallback = 'error') {
  const text = typeof reason === 'string' ? reason : (reason == null ? fallback : String(reason));
  return text.slice(0, MAX_REASON_LENGTH);
}

function normalizeState(raw) {
  const clean = emptyState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;

  if (raw.cooldowns && typeof raw.cooldowns === 'object' && !Array.isArray(raw.cooldowns)) {
    for (const [key, value] of Object.entries(raw.cooldowns)) {
      if (!isSafeKey(key)) continue;
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        clean.cooldowns[key] = { until: value, reason: 'rate_limit' };
      } else if (value && typeof value === 'object' && Number.isFinite(value.until) && value.until > 0) {
        clean.cooldowns[key] = {
          until: value.until,
          reason: sanitizeReason(value.reason, 'rate_limit')
        };
      }
    }
  }

  if (raw.latency && typeof raw.latency === 'object' && !Array.isArray(raw.latency)) {
    for (const [key, value] of Object.entries(raw.latency)) {
      if (!isSafeKey(key) || !value || typeof value !== 'object') continue;
      const ewma = Number(value.ewma);
      const samples = Number(value.samples);
      if (Number.isFinite(ewma) && ewma >= 0 && Number.isInteger(samples) && samples > 0) {
        clean.latency[key] = { ewma: round1(ewma), samples };
      }
    }
  }

  if (raw.errors && typeof raw.errors === 'object' && !Array.isArray(raw.errors)) {
    for (const [key, value] of Object.entries(raw.errors)) {
      if (!isSafeKey(key) || !value || typeof value !== 'object') continue;
      const at = Number(value.at);
      if (Number.isFinite(at) && at > 0) {
        clean.errors[key] = {
          reason: sanitizeReason(value.reason, 'error'),
          at
        };
      }
    }
  }

  return clean;
}

export function defaultStatePath(env = process.env) {
  const explicit = typeof env?.FMA_STATE_PATH === 'string' ? env.FMA_STATE_PATH.trim() : '';
  if (explicit) return explicit;

  const xdg = typeof env?.XDG_CACHE_HOME === 'string' ? env.XDG_CACHE_HOME.trim() : '';
  const localAppData = typeof env?.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : '';
  const base = xdg || localAppData || join(homedir(), '.cache');
  return join(base, 'free-model-aggregator', 'state.json');
}

export function loadState(filePath) {
  if (!filePath || typeof filePath !== 'string') return emptyState();
  try {
    const raw = readFileSync(filePath, 'utf8');
    return normalizeState(JSON.parse(raw));
  } catch {
    return emptyState();
  }
}

export function saveState(filePath, data) {
  if (!filePath || typeof filePath !== 'string') return false;
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const payload = `${JSON.stringify(normalizeState(data), null, 2)}\n`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
    try {
      renameSync(tmpPath, filePath);
    } catch {
      // Windows fallback when destination exists or is briefly locked.
      copyFileSync(tmpPath, filePath);
      rmSync(tmpPath, { force: true });
    }
    return true;
  } catch {
    try { rmSync(tmpPath, { force: true }); } catch {}
    return false;
  }
}

export function createStateStore({ path, now = Date.now } = {}) {
  const state = path ? loadState(path) : emptyState();

  function cooldownUntil(key) {
    if (!isSafeKey(key) || !Object.hasOwn(state.cooldowns, key)) return 0;
    return state.cooldowns[key].until;
  }

  function isCoolingDown(key) {
    return cooldownUntil(key) > now();
  }

  function recordCooldown(key, durationMs, reason = 'rate_limit') {
    if (!isSafeKey(key)) return 0;
    const wait = Number.isFinite(durationMs) ? Math.max(durationMs, MIN_COOLDOWN_MS) : MIN_COOLDOWN_MS;
    const candidate = now() + wait;
    const existing = Object.hasOwn(state.cooldowns, key) ? state.cooldowns[key] : null;
    if (existing && existing.until >= candidate) {
      return existing.until;
    }
    state.cooldowns[key] = { until: candidate, reason: sanitizeReason(reason, 'rate_limit') };
    return candidate;
  }

  function clearCooldown(key) {
    if (!isSafeKey(key)) return;
    delete state.cooldowns[key];
  }

  function recordLatency(key, ms) {
    if (!isSafeKey(key) || typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return;
    const prev = Object.hasOwn(state.latency, key) ? state.latency[key] : null;
    if (!prev) {
      state.latency[key] = { ewma: round1(ms), samples: 1 };
    } else {
      const ewma = (1 - EWMA_ALPHA) * prev.ewma + EWMA_ALPHA * ms;
      state.latency[key] = { ewma: round1(ewma), samples: prev.samples + 1 };
    }
  }

  function recordError(key, reason) {
    if (!isSafeKey(key)) return;
    state.errors[key] = { reason: sanitizeReason(reason, 'error'), at: now() };
  }

  function snapshot() {
    const current = now();
    const cooldowns = {};
    for (const [key, entry] of Object.entries(state.cooldowns)) {
      if (entry.until > current) {
        cooldowns[key] = { until: entry.until, reason: entry.reason };
      } else {
        delete state.cooldowns[key];
      }
    }
    const latency = {};
    for (const [key, entry] of Object.entries(state.latency)) {
      latency[key] = { ewma: entry.ewma, samples: entry.samples };
    }
    const errors = {};
    for (const [key, entry] of Object.entries(state.errors)) {
      errors[key] = { reason: entry.reason, at: entry.at };
    }
    return { version: 1, cooldowns, latency, errors };
  }

  function flush() {
    if (!path) return false;
    return saveState(path, snapshot());
  }

  return {
    isCoolingDown,
    cooldownUntil,
    recordCooldown,
    clearCooldown,
    recordLatency,
    recordError,
    snapshot,
    flush
  };
}
