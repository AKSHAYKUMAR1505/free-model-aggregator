# Free Model Aggregator

Zero-dependency Node.js 24 toolkit for offline chat request conversion, a loopback-only streaming proxy (`fma serve`), provider health checks (`fma doctor`), and explicit multi-provider failover across local and free-tier LLM endpoints.

**[Try the offline browser playground](https://aryanpatelx.github.io/free-model-aggregator/)** · [Release downloads](https://github.com/AryanPatelx/free-model-aggregator/releases) · [Changelog](CHANGELOG.md) · [Open issues](https://github.com/AryanPatelx/free-model-aggregator/issues)

## Offline Wire Converter + Playground

Convert chat requests between OpenAI, Anthropic, and Gemini formats offline with no dependencies or API keys.

```sh
# Run or install from npm (once v0.4.0 is published):
npx free-model-aggregator --help
# Or install from the GitHub release tarball fallback:
npm install -g https://github.com/AryanPatelx/free-model-aggregator/releases/download/v0.4.0/free-model-aggregator-0.4.0.tgz

echo '{"messages":[{"role":"user","content":"Hello"}],"max_tokens":64}' | fma openai-to-anthropic example-model
```

Routes: `openai-to-anthropic`, `openai-to-gemini`, and `anthropic-to-openai`. Each route requires a target model name. Remote image URLs are rejected by `openai-to-gemini`; system and developer instructions are merged in input order for Anthropic and Gemini; positive token limits and JSON tool arguments are validated.

The [browser playground](https://aryanpatelx.github.io/free-model-aggregator/) runs completely offline (`connect-src 'none'`) and includes:
- **Request Converter & Round-Trip Diff** with copy-as-`curl` for the local proxy.
- **SSE Stream Simulator** for Anthropic and Gemini streams converted to OpenAI chunks.
- **Local Proxy Quickstart** snippets for coding tools and `curl`.

## `fma serve` Local Proxy

Run a loopback-only (`127.0.0.1:4141`) OpenAI- and Anthropic-compatible proxy with **streaming (SSE), tool calling, and vision** support plus ordered failover:

```sh
fma init
fma serve --config fma.json --strategy fastest
fma serve --models ollama/llama3.2,openrouter/OWNER/MODEL:free
# or configure via environment variables:
FMA_MODELS="ollama/llama3.2,groq/llama-3.3-70b-versatile" fma serve --port 4141
```

Flags: `--config <path>` (defaults to `FMA_CONFIG_PATH` or `./fma.json` if present), `--host` (default `127.0.0.1`), `--port` (default `4141`), `--models` (comma-separated `provider/model` list; falls back to `FMA_MODELS`), `--strategy order|fastest` (default `order`; `fastest` sorts candidates using EWMA latency from `state.json`), `--timeout <ms>` (`1000`–`300000`, default `30000`), and `--token <secret>` (falls back to `FMA_PROXY_TOKEN`). Binding to a non-loopback `--host` logs a warning — always set `--token` / `FMA_PROXY_TOKEN` if exposing beyond loopback.

### Configuration (`fma init` & `fma.json`)

Run `fma init` to generate a starter `fma.json` plus ready-to-paste snippets for `curl`, Cursor, Cline, OpenCode, and Claude Code. Supported keys:
- `models`: array of `provider/model` IDs.
- `aliases`: map of alias name (e.g. `auto`, `fast`, `coding`) to ordered `provider/model` arrays.
- `strategy`: `"order"` (default) or `"fastest"` (uses EWMA latency recorded in `state.json`).
- `timeout`: request timeout in ms (`1000`–`300000`, default `30000`).
- `host` / `port`: bind address (default `127.0.0.1:4141`).
- `customProviders`: extra OpenAI-compatible endpoints (`name`, `base`, `wire: "openai"`, `local`, `keyEnv`). Always reference credentials via `keyEnv` (environment variable name) — raw secret fields (`apiKey`, `token`, `secret`, etc.) are rejected.

Endpoints:
- `GET /health` — server host, configured models, and provider configuration flags (never secrets; returns minimal `{ "ok": true }` when unauthenticated and `--token` is set).
- `GET /stats` — live request counts, failover counts, EWMA latency, and active cooldowns (zero prompts or secrets).
- `GET /v1/models` — configured model list (OpenAI shape, or Anthropic shape when `x-api-key` is sent).
- `POST /v1/chat/completions` — OpenAI-format chat requests (JSON or `stream: true` SSE).
- `POST /v1/messages` — Anthropic-format messages requests (JSON or `stream: true` SSE).
- `POST /v1/messages/count_tokens` — offline token estimator for Claude Code compatibility.

Requests targeting a configured `provider/model` try that model first, followed by the remaining configured models. Using `"model": "auto"` (or a configured alias) resolves and walks the candidate list according to `--strategy`.

### Client configs

**curl (OpenAI wire)**
```sh
curl http://127.0.0.1:4141/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"auto","stream":true,"messages":[{"role":"user","content":"Hello"}]}'
```

**Cursor** — Settings → Models → Override OpenAI Base URL:
```text
Base URL: http://127.0.0.1:4141/v1
API Key:  fma-local
Model:    auto
```

**Cline** — API Provider: `OpenAI Compatible`:
```text
Base URL: http://127.0.0.1:4141/v1
API Key:  fma-local
Model ID: auto
```

**OpenCode** (`opencode.json`):
```json
{
  "provider": {
    "fma": {
      "npm": "@ai-sdk/openai-compatible",
      "options": { "baseURL": "http://127.0.0.1:4141/v1", "apiKey": "fma-local" },
      "models": { "auto": { "name": "FMA Auto Failover" } }
    }
  }
}
```

**Claude Code** (Anthropic wire):
```sh
ANTHROPIC_BASE_URL=http://127.0.0.1:4141 ANTHROPIC_API_KEY=fma-local claude
```

## 7 Opt-In Free-Tier Providers

Remote providers are strictly opt-in: no request leaves your machine unless you set its key and list a model from that provider.

| Provider ID | Type | Wire | Env Var | Notes |
| --- | --- | --- | --- | --- |
| `ollama` | Local | OpenAI | *(none)* | `http://127.0.0.1:11434/v1`; excludes `:cloud` / `-cloud` tags |
| `lmstudio` | Local | OpenAI | *(none)* | `http://127.0.0.1:1234/v1` |
| `openrouter` | Remote | OpenAI | `OPENROUTER_API_KEY` | Enforces `:free` slug and numeric zero prompt/completion pricing |
| `groq` | Remote | OpenAI | `GROQ_API_KEY` | `https://api.groq.com/openai/v1` |
| `cerebras` | Remote | OpenAI | `CEREBRAS_API_KEY` | `https://api.cerebras.ai/v1` |
| `mistral` | Remote | OpenAI | `MISTRAL_API_KEY` | `https://api.mistral.ai/v1` |
| `gemini` | Remote | Gemini | `GEMINI_API_KEY` | Translated to/from OpenAI and Anthropic formats |

Check current rate limits, data policies, and free-tier terms directly with each provider.

## Streaming + Tool Calling + Vision

- Streams translate between Anthropic SSE, Gemini SSE, and OpenAI SSE chunks without buffering the full response.
- Tool calls, parallel tool indices, `tool_choice`, tool results, and inline `image_url` vision parts pass through intact where supported by the target wire.
- Failover is **capability-aware** (`tools` / `vision`): candidates known not to support the required capability are skipped or deprioritized before fallback.
- Failover supports **pre-first-chunk SSE failover**: if a streaming upstream fails before emitting its first chunk, the proxy seamlessly retries the next candidate.
- Failover triggers on network errors, timeouts, HTTP `408`/`429`/`5xx`, truncated/malformed JSON, and retryable OpenRouter HTTP 200 error payloads.
- Non-retryable client/auth errors (`400`, `401`, `403`, `404`) and content refusals (`refusal` / `content_filter`) stop immediately instead of retrying on another provider.

## `fma doctor` & Persistent Cooldowns

Check provider configuration, live reachability, model counts, measured latency, and active cooldowns:

```sh
fma doctor
fma doctor ollama groq gemini
```

Cooldowns (from HTTP `429` + `Retry-After`, defaulting to 60s) and EWMA latency are persisted locally without storing prompts or keys:
- Override location with `FMA_STATE_PATH`.
- Default location: `$XDG_CACHE_HOME/free-model-aggregator/state.json`, `%LOCALAPPDATA%\free-model-aggregator\state.json`, or `~/.cache/free-model-aggregator/state.json`.
- Writes are atomic; corrupt JSON recovers safely; expired cooldowns are pruned automatically.

## Existing One-Shot CLI

All v0.1/v0.2 commands remain backwards compatible:

```sh
fma --help
fma models ollama
fma models openrouter
fma models all
fma models groq llama-3.3-70b-versatile
echo 'Explain the water cycle in two sentences.' | fma chat ollama/llama3.2
echo 'Suggest a project name.' | fma chat ollama/llama3.2 openrouter/OWNER/MODEL:free
echo '{"messages":[{"role":"user","content":"Hello"}]}' | fma openai-to-gemini example-model
```

### JavaScript API

```js
import { convertRequest } from 'free-model-aggregator';
import { catalog, createRouter } from 'free-model-aggregator/router';
import { discoverModels, providerStatus } from 'free-model-aggregator/adapters';
import { createStateStore } from 'free-model-aggregator/state';
import { runDoctor, formatDoctor } from 'free-model-aggregator/doctor';
import { createProxyRouter, createProxyServer } from 'free-model-aggregator/proxy';
```

## Security & Privacy Model

- **Loopback-only default & optional proxy token**: `fma serve` binds to `127.0.0.1` unless you explicitly pass `--host`. Non-loopback binds emit a warning; use `--token <secret>` or `FMA_PROXY_TOKEN` to require bearer/`x-api-key` auth.
- **Opt-in remote fallbacks**: every selected fallback model may receive the same prompt (including after a timeout). Only list remote providers you consent to sending that data to.
- **Zero secret echoing**: API keys and `Authorization` / `x-api-key` headers are never printed in CLI output, `/health`, `/stats`, `fma doctor`, `state.json`, or error messages. `fma.json` rejects raw secret fields and requires `keyEnv`.
- **Hardened requests & state**: catalog discovery uses `redirect: 'error'`, proxy requests are capped at 4 MiB (`413` on overflow), `state.json` and `/stats` store only counts, cooldown timestamps, latency stats, and truncated error codes (zero prompts or secrets), and there is zero telemetry.
- **Offline playground**: `docs/index.html` enforces `default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'`.

## Contribute

[Follow the first contribution guide](CONTRIBUTING.md) or [browse starter issues](https://github.com/AryanPatelx/free-model-aggregator/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Run checks locally with Node.js 24.13.0:

```sh
node --test
node build.mjs
node dist/cli.mjs --help
```

Edit source modules in the repo root and `lib/`; commit regenerated files in `dist/` and `docs/` with source changes.

## Contributor Credits

Thank you to everyone who has contributed fixes, tests, and documentation:

@airwaves913 · @AKSHAYKUMAR1505 · @amanpandey9096 · @Amritanshu355 · @AnkitPorwal04 · @devoleve · @Eljees · @EwertonLealBR · @hunkyukang · @IamWasee · @k9ddo · @Mahdere2 · @MalcolmChen97 · @MancheelaNithinkumar · @memostudycode · @ohi07 · @prabhusatwika · @prascli · @Satyam810 · @semih-aydin · @senarais · @syrah09 · @viftode4 — plus `nightlab-agent` (automated)

If this project helps you, feel free to leave a star on GitHub.

## Maintenance & History

This MIT-licensed project started as an AI-assisted [make.fun entry](https://make.fun/bounty/free-model-aggregator-01) and continues with AI-assisted maintenance — patches are reviewed and tested with offline regression suites, and contributors are asked to disclose AI assistance in pull requests. The original contest harness in `main.ts` requires `MAKEFUN_PROMPT_FILE` and contest provider endpoints; the CLI, proxy, and browser playground work independently.
