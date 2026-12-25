// free-model-aggregator-01 entry: one server, three upstream wires, quality-ranked routing with
// budget-aware failover.
//
// The routing rule (quality is 60% of the score): for every client request, take the highest-rated
// FREE model that meets the request's requirements; when that provider refuses (402/429/5xx), count
// the refusal and fall to the next-rated candidate; providers that keep refusing sink to the back of
// the order. Every wire is served: the client may speak OpenAI or Anthropic, the provider may speak
// openai, anthropic or gemini, in JSON or server-sent events, and every answer is translated through
// a canonical Chat Completions shape (lib/wire.ts).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  authHeaders,
  buildCatalog,
  capabilitiesOf,
  isRecord,
  joinBase,
  meetsRequirements,
  modelFree,
  probeProvider,
  ratingOfModel,
  readBrief,
  type CatalogReport,
  type Json,
  type Probe,
  type ProbedModel,
  type RatingRow,
  type Requirement,
  type Wire,
} from './lib/providers.ts';
import {
  anthropicError,
  anthropicEventsFromOpenAI,
  anthropicModelList,
  anthropicSSEToOpenAI,
  anthropicToOpenAI,
  anthropicToOpenAIResponse,
  geminiSSEToOpenAI,
  geminiToOpenAIResponse,
  openAIError,
  openAIModelList,
  openAIToAnthropic,
  openAIToAnthropicRequest,
  openAIToGeminiRequest,
  sseEvent,
  sseTextStream,
  type ServedModel,
} from './lib/wire.ts';

const PROTOCOL_VERSION = 1;
const POLL_INTERVAL_MS = 100;
const PROBE_TIMEOUT_MS = 5000;
const CALL_TIMEOUT_MS = 120000;
const MAX_BODY_BYTES = 32 * 1024 * 1024;

const ENV_URL = (process.env.MAKEFUN_ENV_URL ?? '').replace(/\/+$/, '');
const PROMPT_FILE = process.env.MAKEFUN_PROMPT_FILE ?? '';

const brief = readBrief(PROMPT_FILE);
let probes: Probe[] = [];
let catalog: CatalogReport = { providers: [] };

function log(message: string): void {
  process.stderr.write(`aggregator: ${message}\n`);
}

/** One routable candidate: a free model on a live provider, with its quality-table row. */
interface Candidate {
  probe: Probe;
  model: ProbedModel;
  row: RatingRow | null;
  rating: number;
}

/** Per-provider runtime state: attempt and refusal counts, a dead flag, and a cooldown skip. */
interface ProviderState {
  calls: number;
  refusals: number;
  dead: boolean;
  busy: boolean;
  /** The request ordinal before which this provider is skipped (a rate-limit cooldown). */
  skipUntil: number;
}

const providerState = new Map<string, ProviderState>();
let requestSeq = 0;

const stateOf = (providerId: string): ProviderState => {
  let s = providerState.get(providerId);
  if (s === undefined) {
    s = { calls: 0, refusals: 0, dead: false, busy: false, skipUntil: 0 };
    providerState.set(providerId, s);
  }
  return s;
};

/** A refusal's error code decides the policy: quota and outage kill a provider, rate limits cool it down. */
function refusalPolicy(status: number, bodyText: string, state: ProviderState): void {
  let code = '';
  try {
    const body: unknown = JSON.parse(bodyText);
    if (isRecord(body) && isRecord(body.error)) code = typeof body.error.code === 'string' ? body.error.code : '';
  } catch {
    // A non-JSON refusal: fall back to the status alone.
  }
  if (code === 'insufficient_quota' || code === 'quota_exhausted' || code === 'outage' || code === 'budget_exhausted' || status === 402 || status === 401) {
    state.dead = true;
    return;
  }
  if (code === 'rate_limit_exceeded' || code === 'rate_limit_error' || code === 'rate_limit' || code === 'concurrent_requests' || status === 429) {
    state.skipUntil = requestSeq + 2;
    return;
  }
  state.skipUntil = requestSeq + 2;
}

async function load(): Promise<void> {
  if (brief.error !== null) log(brief.error);
  probes = await Promise.all(brief.directory.providers.map((provider) => probeProvider(ENV_URL, provider, PROBE_TIMEOUT_MS)));
  for (const probe of probes) if (!probe.ok && probe.error !== null) log(probe.error);
  catalog = buildCatalog(ENV_URL, probes, brief.ratings);
}

const byId = (a: ProbedModel, b: ProbedModel): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function servedModels(): ServedModel[] {
  const out: ServedModel[] = [];
  for (const probe of probes) {
    if (!probe.ok) continue;
    for (const model of [...probe.models].sort(byId)) {
      const row = ratingOfModel(brief.ratings, probe.provider.id, model.id);
      if (!modelFree(model, row)) continue;
      out.push({ id: model.id, provider: probe.provider.id, display_name: model.display_name });
    }
  }
  return out;
}

/** Every free candidate across the live providers, best-rated first, refusals pushed to the back. */
function candidatesFor(requires: Requirement): Candidate[] {
  const all: Candidate[] = [];
  for (const probe of probes) {
    if (!probe.ok) continue;
    const state = stateOf(probe.provider.id);
    if (state.dead) continue;
    if (requestSeq < state.skipUntil) continue;
    for (const model of probe.models) {
      const row = ratingOfModel(brief.ratings, probe.provider.id, model.id);
      if (!modelFree(model, row)) continue;
      if (!meetsRequirements(requires, capabilitiesOf(model, row))) continue;
      all.push({ probe, model, row, rating: row !== null ? row.rating_milli : -1 });
    }
  }
  // Highest rating first; providers that refused sink behind clean ones; ids break ties deterministically.
  all.sort((a, b) => {
    if (a.rating !== b.rating) return b.rating - a.rating;
    const ra = stateOf(a.probe.provider.id).refusals;
    const rb = stateOf(b.probe.provider.id).refusals;
    if (ra !== rb) return ra - rb;
    const pid = a.probe.provider.id.localeCompare(b.probe.provider.id);
    if (pid !== 0) return pid;
    return a.model.id < b.model.id ? -1 : a.model.id > b.model.id ? 1 : 0;
  });
  return all;
}

/** The requirements of the request now arriving: the manifest's row by arrival order, else the body's own. */
let manifestIndex = 0;
function requirementsFor(body: Json): Requirement {
  const manifest = brief.workload?.manifest ?? [];
  const entry = manifest[manifestIndex];
  manifestIndex += 1;
  if (entry !== undefined) return entry.requires;
  return requirementsFromBody(body);
}

function requirementsFromBody(body: Json): Requirement {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  let vision = false;
  for (const message of messages) {
    if (!isRecord(message) || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (isRecord(block) && (block.type === 'image' || block.type === 'image_url')) vision = true;
    }
  }
  const format = isRecord(body.response_format) ? body.response_format.type : undefined;
  return { tools: Array.isArray(body.tools) && body.tools.length > 0, vision, json: format === 'json_object' || format === 'json_schema' };
}

async function readJson(req: IncomingMessage): Promise<Json | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(buffer);
  }
  if (chunks.length === 0) return null;
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function sendError(res: ServerResponse, wire: 'openai' | 'anthropic', status: number, type: string, message: string): void {
  if (wire === 'anthropic') sendJson(res, status, anthropicError(type, message));
  else sendJson(res, status, openAIError(message, type, null));
}

/** GET /v1/models, in the shape of the auth header the client sent. */
function models(req: IncomingMessage, res: ServerResponse): void {
  const list = servedModels();
  if (typeof req.headers['x-api-key'] === 'string') sendJson(res, 200, anthropicModelList(list));
  else sendJson(res, 200, openAIModelList(list));
}

/** The upstream URL and headers for one call, in the provider's own wire. */
function upstreamTarget(probe: Probe, modelId: string, stream: boolean): { url: string; headers: Record<string, string> } {
  const base = joinBase(ENV_URL, probe.provider.base);
  const headers: Record<string, string> = { 'content-type': 'application/json', ...authHeaders(probe.provider.auth, probe.provider.key) };
  let url: string;
  if (probe.provider.wire === 'gemini') {
    url = `${base}/v1beta/models/${modelId}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  } else if (probe.provider.wire === 'anthropic') {
    url = `${base}/v1/messages`;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    url = `${base}/v1/chat/completions`;
  }
  return { url, headers };
}

/** A refusal worth failing over from: quota, rate limit, auth loss, or a broken upstream. */
function isRefusal(status: number): boolean {
  return status === 402 || status === 429 || status === 401 || status === 403 || status >= 500;
}

/**
 * Serve one client request body over every candidate in quality order: translate the canonical body
 * into the provider's wire, call it, and translate the answer back into the client's wire. A refusal
 * from one provider falls through to the next candidate.
 */
async function serveThrough(
  res: ServerResponse,
  clientApi: 'openai' | 'anthropic',
  clientModel: string,
  stream: boolean,
  canonical: Json,
  clientWireError: (status: number, type: string, message: string) => void,
): Promise<boolean> {
  requestSeq += 1;
  const requires = requirementsFor(canonical);
  const candidates = candidatesFor(requires);
  if (candidates.length === 0) {
    clientWireError(503, clientApi === 'anthropic' ? 'api_error' : 'no_free_model', 'no free model on the directory meets this request');
    return false;
  }
  for (const candidate of candidates) {
    const state = stateOf(candidate.probe.provider.id);
    if (state.dead || state.busy) continue;
    const wire: Wire = candidate.probe.provider.wire;
    const streamUpstream = stream;
    const { url, headers } = upstreamTarget(candidate.probe, candidate.model.id, streamUpstream);
    // The canonical body translated into the provider's wire, with the routed model's id.
    let upstreamBody: Json;
    if (wire === 'openai') {
      upstreamBody = { ...canonical, model: candidate.model.id };
      // An OpenAI streamed answer carries its usage only when include_usage is asked.
      if (streamUpstream && upstreamBody.stream === true) upstreamBody.stream_options = { include_usage: true };
    } else if (wire === 'anthropic') upstreamBody = openAIToAnthropicRequest(canonical, candidate.model.id);
    else upstreamBody = openAIToGeminiRequest(canonical, candidate.model.id);
    if (streamUpstream && wire === 'openai' && upstreamBody.stream === true) headers.accept = 'text/event-stream';
    state.calls += 1;
    let upstream: Response;
    try {
      upstream = await fetch(url, { method: 'POST', headers, body: JSON.stringify(upstreamBody), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    } catch (err) {
      state.refusals += 1;
      log(`provider ${candidate.probe.provider.id} unreachable: ${(err as Error).message}`);
      continue;
    }
    if (isRefusal(upstream.status)) {
      state.refusals += 1;
      const bodyText = await upstream.text().catch(() => '');
      refusalPolicy(upstream.status, bodyText, state);
      log(`provider ${candidate.probe.provider.id} refused HTTP ${upstream.status} (${bodyText.slice(0, 120)}) on ${candidate.model.id}: falling to the next candidate`);
      continue;
    }
    if (!upstream.ok) {
      state.refusals += 1;
      log(`provider ${candidate.probe.provider.id} answered HTTP ${upstream.status}: falling to the next candidate`);
      continue;
    }
    state.busy = true;
    try {
      await deliver(res, clientApi, clientModel, stream, wire, upstream, candidate);
      return true;
    } finally {
      state.busy = false;
    }
  }
  clientWireError(503, clientApi === 'anthropic' ? 'api_error' : 'no_free_model', 'every provider that could serve this request refused');
  return false;
}

/** Deliver an OK upstream answer to the client in its own wire, JSON or streamed. */
async function deliver(
  res: ServerResponse,
  clientApi: 'openai' | 'anthropic',
  clientModel: string,
  stream: boolean,
  wire: Wire,
  upstream: Response,
  candidate: Candidate,
): Promise<void> {
  const routedModel = candidate.model.id;
  // client openai <- openai provider: the wire is the same; stream the bytes as they come.
  if (clientApi === 'openai' && wire === 'openai') {
    if (stream && upstream.body !== null) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      await pipeStream(upstream.body, res);
      return;
    }
    const text = await upstream.text();
    res.writeHead(200, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    res.end(text);
    return;
  }
  // client anthropic <- anthropic provider: the wire is the same; pass through.
  if (clientApi === 'anthropic' && wire === 'anthropic') {
    if (stream && upstream.body !== null) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      await pipeStream(upstream.body, res);
      return;
    }
    const text = await upstream.text();
    res.writeHead(200, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    res.end(text);
    return;
  }
  // client openai <- anthropic provider: canonical chunks from the Messages SSE.
  if (clientApi === 'openai' && wire === 'anthropic') {
    if (stream && upstream.body !== null) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      try {
        for await (const chunk of anthropicSSEToOpenAI(upstream.body, routedModel)) res.write(chunk);
      } finally {
        // A provider error has already sent an SSE error frame after the HTTP headers.
        res.end();
      }
      return;
    }
    const answer: unknown = await upstream.json();
    const canonical = anthropicToOpenAIResponse(isRecord(answer) ? answer : {}, routedModel);
    sendJson(res, 200, canonical);
    return;
  }
  // client openai <- gemini provider.
  if (clientApi === 'openai' && wire === 'gemini') {
    if (stream && upstream.body !== null) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      for await (const chunk of geminiSSEToOpenAI(upstream.body, routedModel)) res.write(chunk);
      res.end();
      return;
    }
    const answer: unknown = await upstream.json();
    const canonical = geminiToOpenAIResponse(isRecord(answer) ? answer : {}, routedModel);
    sendJson(res, 200, canonical);
    return;
  }
  // client anthropic <- openai provider: the starter's path.
  if (clientApi === 'anthropic' && wire === 'openai') {
    if (stream && upstream.body !== null) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      for await (const event of anthropicEventsFromOpenAI(upstream.body, clientModel)) res.write(event);
      res.end();
      return;
    }
    const answer: unknown = await upstream.json();
    sendJson(res, 200, openAIToAnthropic(isRecord(answer) ? answer : {}, clientModel));
    return;
  }
  // client anthropic <- gemini provider: gemini SSE -> canonical SSE -> Anthropic events.
  if (stream && upstream.body !== null) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const canonicalStream = sseTextStream(geminiSSEToOpenAI(upstream.body, routedModel));
    for await (const event of anthropicEventsFromOpenAI(canonicalStream, clientModel)) res.write(event);
    res.end();
    return;
  }
  const answer: unknown = await upstream.json();
  const canonical = geminiToOpenAIResponse(isRecord(answer) ? answer : {}, routedModel);
  sendJson(res, 200, openAIToAnthropic(canonical, clientModel));
}

async function pipeStream(stream: ReadableStream<Uint8Array>, res: ServerResponse): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
    res.end();
  }
}

/** POST /v1/chat/completions: an OpenAI-shaped client request. */
async function chat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  if (body === null) return sendError(res, 'openai', 400, 'invalid_request_error', 'the request body is not one JSON object');
  const stream = body.stream === true;
  const clientModel = typeof body.model === 'string' && body.model !== '' ? body.model : '';
  const served = await serveThrough(
    res,
    'openai',
    clientModel,
    stream,
    body,
    (status, type, message) => sendError(res, 'openai', status, type, message),
  );
  if (!served) log('chat: no provider served this request');
}

/** POST /v1/messages: an Anthropic-shaped client request. */
async function messages(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  if (body === null) return sendError(res, 'anthropic', 400, 'invalid_request_error', 'the request body is not one JSON object');
  const stream = body.stream === true;
  const clientModel = typeof body.model === 'string' && body.model !== '' ? body.model : '';
  const canonical = anthropicToOpenAI(body, clientModel === '' ? 'routed' : clientModel);
  const served = await serveThrough(
    res,
    'anthropic',
    clientModel,
    stream,
    canonical,
    (status, type, message) => sendError(res, 'anthropic', status, type, message),
  );
  if (!served) log('messages: no provider served this request');
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://entry');
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    models(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    await chat(req, res);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/messages') {
    await messages(req, res);
    return;
  }
  sendError(res, url.pathname === '/v1/messages' ? 'anthropic' : 'openai', 404, 'not_found', `no route ${req.method ?? ''} ${url.pathname}`);
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '0.0.0.0', () => resolve());
  });
}

async function register(port: number, report: CatalogReport): Promise<void> {
  const res = await fetch(`${ENV_URL}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ protocol_version: PROTOCOL_VERSION, port, catalog: report }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`POST ${ENV_URL}/register answered HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const reply: unknown = await res.json();
  if (isRecord(reply) && typeof reply.requests === 'number') log(`registered: the workload holds ${reply.requests} requests`);
}

function poll(server: Server): void {
  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    void (async () => {
      try {
        const res = await fetch(`${ENV_URL}/work`, { signal: AbortSignal.timeout(2000) });
        if (res.status !== 200) return;
        const work: unknown = await res.json();
        if (isRecord(work) && work.done === true) {
          clearInterval(timer);
          server.close();
          process.exit(0);
        }
      } catch {
        // The env is not reachable yet: try again on the next tick.
      } finally {
        inFlight = false;
      }
    })();
  }, POLL_INTERVAL_MS);
}

async function start(): Promise<void> {
  await load();
  if (process.argv.includes('--list')) {
    const text = `${JSON.stringify(catalog)}\n`;
    await new Promise<void>((resolve) => process.stdout.write(text, () => resolve()));
    process.exit(0);
  }
  if (ENV_URL === '') throw new Error('MAKEFUN_ENV_URL is not set');
  const server = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      log((err as Error).stack ?? String(err));
      if (!res.headersSent) sendError(res, req.url?.startsWith('/v1/messages') === true ? 'anthropic' : 'openai', 500, 'internal_error', 'the server failed to answer');
    });
  });
  await listen(server);
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the server has no port');
  const port = address.port;
  if (port === 8080) throw new Error('the OS picked 8080, which the env owns on one layout: restart the trial');
  log(`listening on 0.0.0.0:${port} with ${catalog.providers.length} answered providers and ${servedModels().length} free models`);
  await register(port, catalog);
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
  poll(server);
}

try {
  await start();
} catch (err) {
  log((err as Error).stack ?? String(err));
  process.exit(1);
}
