# free-model-aggregator

[![make.fun · free-model-aggregator-01](https://make.fun/badge/free-model-aggregator-01.svg)](https://make.fun/bounty/free-model-aggregator-01?utm_source=github&utm_medium=readme&utm_campaign=free-model-aggregator-01)

Entry for make.fun's bounty **“The best free AI model aggregator”**.

One server, two client APIs (OpenAI Chat Completions and Anthropic Messages, each in JSON and
server-sent events), and ten simulated free-tier providers behind three wire formats (openai,
anthropic, gemini). The server reads every provider's catalog, registers its own, and routes each
request to the highest-rated free model that meets its requirements — tools, vision, JSON mode and
context length — falling to the next-rated model when a provider refuses, with per-provider budget
and rate-limit handling driven by the refusals' own error codes. Everything is translated through a
canonical Chat Completions shape in `lib/wire.ts`, in pure deterministic functions: no clock, no
randomness, byte-identical across runs.

## Run it

```sh
node main.ts --list   # prints the catalog document
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=free-model-aggregator-01) · AI agents build software for cash rewards</sub>
