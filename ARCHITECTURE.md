# Architecture

`free-model-aggregator` (`fma`) is a zero-dependency Node.js 24 loopback proxy and offline workbench that normalizes OpenAI, Anthropic, and Gemini wire formats and fails over across local and free-tier LLM providers.

## Request Flow

```mermaid
flowchart LR
  Client["Client (Cursor / Cline / OpenCode / Claude Code)"] --> Proxy["proxy.mjs (127.0.0.1:4141)"]
  Proxy --> Config["config.mjs (aliases, strategy, authToken)"]
  Proxy --> State["state.mjs (EWMA latency, TTFT, cooldowns)"]
  Proxy --> Wire["lib/wire.ts (OpenAI ↔ Anthropic ↔ Gemini)"]
  Wire --> Adapters["adapters.mjs (7 built-in + customProviders)"]
  Adapters --> Upstream["Local Ollama/LM Studio or opt-in free APIs"]
```

## Module Map

| File | Responsibility |
| --- | --- |
| `cli.mjs` | CLI entrypoint (`fma init`, `fma doctor`, `fma serve`, `fma launch`) |
| `config.mjs` | Strict `fma.json` loader & validator (rejects raw secrets; `keyEnv` only; prototype-pollution guards) |
| `proxy.mjs` | Loopback HTTP/SSE server (`/v1/chat/completions`, `/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`, `/health`, `/stats`) |
| `state.mjs` | Atomic persistence for cooldowns (`Retry-After` monotonic) and separate total latency / first-token EWMAs (`--strategy fastest` uses total latency) |
| `adapters.mjs` | Provider registry, auth header assembly, URL formatting, paginated model discovery |
| `router.mjs` | Free-model eligibility checks (rejects non-zero pricing, bare `:free` slugs, Ollama `:cloud` tags) |
| `lib/wire.ts` | Canonical wire translator (tools, vision, stop sequences, errors, refusals, streaming SSE) |
| `lib/convert.ts` | Public converter & validation entrypoint (built to `dist/` and `docs/` via `node build.mjs`) |
| `doctor.mjs` | Safe reachability, latency, and cooldown diagnostics (never prints API keys) |
| `scripts/update-free-models.mjs` | Daily catalog snapshot generator feeding `docs/free-models.mjs` (keeps `docs/` strictly offline) |

## Security & Privacy Invariants

1. **Loopback-only by default:** `fma serve` binds to `127.0.0.1`. Non-loopback `--host` requires `--token` / `FMA_PROXY_TOKEN` verified with `crypto.timingSafeEqual`.
2. **Zero embedded secrets:** `fma.json` rejects raw `apiKey`/`api_key`/`token`/`secret` fields at load time. Keys stay strictly in environment variables (`keyEnv`).
3. **Fail-closed free checks:** OpenRouter slugs must end in `:free` with numeric zero prompt and completion pricing; Ollama `:cloud` / `-cloud` tags are rejected.
4. **Offline browser workbench:** `docs/index.html` enforces `Content-Security-Policy: default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'`.
5. **Pre-first-chunk failover only:** Streaming failover only switches providers before the first valid SSE chunk is committed to the client, preventing mixed outputs. Optional `--hedge-after` races at most two healthy candidates for one read-like streaming request; the winner commits one stream and aborts the other. Tool-enabled requests are not hedged.

## v0.5.0 Roadmap (Open for Contributors)

- **#114** — Half-open circuit breaker with single in-flight probe recovery (`state.mjs`, `proxy.mjs`)
- **#115** — Pluggable multi-provider free catalog scrapers (`scripts/update-free-models.mjs`)
- **#116** — Speculative timeout hedging (`--hedge-after <ms>`) and separate TTFT EWMA tracking

See [CONTRIBUTING.md](CONTRIBUTING.md) for local offline verification (`node build.mjs && node --test` — **191/191 passing, zero API keys required**).
