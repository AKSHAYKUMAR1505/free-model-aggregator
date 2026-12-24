#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {discoverModels,listProviderIds,providerKey,PROVIDERS} from './adapters.mjs';
import {formatDoctor,runDoctor} from './doctor.mjs';
import {createProxyServer} from './proxy.mjs';
import {createRouter} from './router.mjs';
import {createStateStore,defaultStatePath} from './state.mjs';

const HELP = `fma models <${listProviderIds().join('|')}|all> [model ...]
fma chat source/model [fallback ...]   < prompt.txt
fma serve [--host 127.0.0.1] [--port 4141] [--models m1,m2,...]
fma doctor [source ...]
fma openai-to-anthropic|openai-to-gemini|anthropic-to-openai model < request.json

Providers: ollama, lmstudio, openrouter, groq, cerebras, mistral, gemini
FMA_MODELS sets default comma-separated models for serve.
FMA_STATE_PATH overrides the local cooldown/latency cache path.
Only chat and serve send prompts. Each configured fallback may receive the same prompt.`;

function parseServeArgs(argv) {
  let host = '127.0.0.1';
  let port = 4141;
  let rawModels = process.env.FMA_MODELS ?? '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    let flag = arg;
    let value;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      flag = arg.slice(0, eq);
      value = arg.slice(eq + 1);
    }
    const next = () => {
      if (value !== undefined) return value;
      if (i + 1 >= argv.length) throw Error(`Missing value for ${flag}.`);
      return argv[++i];
    };
    if (flag === '--host') host = next();
    else if (flag === '--port') {
      const parsed = Number(next());
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        throw Error('Port must be an integer between 0 and 65535.');
      }
      port = parsed;
    } else if (flag === '--models') rawModels = next();
    else throw Error(`Unknown option: ${flag}`);
  }
  const models = rawModels.split(',').map(s => s.trim()).filter(Boolean);
  return {host, port, models};
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(HELP);
  } else if (cmd === 'models') {
    const source = args[0];
    const filter = args.slice(1);
    let rows;
    if (source === 'all') {
      const results = [];
      for (const id of listProviderIds()) {
        const p = PROVIDERS[id];
        if (!p.local && id !== 'openrouter' && !providerKey(id)) continue;
        try {
          results.push(...await discoverModels(id));
        } catch {
          // Skip unreachable providers when querying all catalogs.
        }
      }
      rows = results.sort((a, b) => (b.context ?? 0) - (a.context ?? 0));
    } else {
      rows = await discoverModels(source);
    }
    console.log(JSON.stringify(rows.filter(r => !filter.length || filter.includes(r.model)), null, 2));
  } else if (cmd === 'chat') {
    const answer = await createRouter()(args, readFileSync(0, 'utf8'));
    console.log(JSON.stringify(answer, null, 2));
  } else if (cmd === 'doctor') {
    const store = createStateStore({path: defaultStatePath()});
    const report = await runDoctor({sources: args.length ? args : undefined, store});
    store.flush();
    console.log(formatDoctor(report));
  } else if (cmd === 'serve') {
    const {host, port, models} = parseServeArgs(args);
    const store = createStateStore({path: defaultStatePath()});
    const proxy = createProxyServer({host, port, models, store});
    const info = await proxy.listen();
    console.log(`Listening on ${info.url} (${models.length} model${models.length === 1 ? '' : 's'})`);
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      store.flush();
      proxy.close().finally(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } else {
    const {convertRequest} = await import('./convert.mjs');
    let input;
    try { input = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')); }
    catch { throw Error('Expected a JSON request on stdin.'); }
    console.log(JSON.stringify(convertRequest(cmd, args[0], input), null, 2));
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Malformed provider response.' : error.message);
  process.exitCode = 1;
}
