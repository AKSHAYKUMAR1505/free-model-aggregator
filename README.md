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

## Offline request converter

With Node.js 24, translate a request locally without installing packages, sending prompts or supplying API keys. This example works in PowerShell and Bash.

```sh
echo '{"messages":[{"role":"user","content":"Hello"}]}' | node convert.ts openai-to-anthropic target-model
node --test convert.test.mjs
```

Choose `openai-to-anthropic`, `anthropic-to-openai` or `openai-to-gemini` and supply the destination model name. Input is one JSON request on standard input. Output is a translated JSON body. Inspect results before use, especially for tools and multimodal messages. Unsupported fields may be omitted.

When converting to Gemini, each tool result uses the function name from the preceding
call with the same ID, even if parallel results arrive out of order. If no matching
call is present, the converter keeps the ID as the name, or uses `tool` if the ID is missing.

## Contribute

[Browse beginner-friendly issues](https://github.com/AryanPatelx/free-model-aggregator/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Fork the repository, create a branch and run `node --test convert.test.mjs` from the repository root. The tests use synthetic requests and require no network access.

Try a real integration using synthetic data. Useful contributions include failing examples for mixed text and images, tool results, streaming chunks split across Unicode characters or missing usage counts. Include a minimal sanitized input, expected output and regression test. Keep credentials and private chats out of fixtures. Run the tests above and describe what changed in the pull request.

## Contest server

The original command below requires the make.fun environment, including `MAKEFUN_PROMPT_FILE` and provider endpoints. Use the offline converter above outside the contest.

```sh
node main.ts --list   # prints the catalog document
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=free-model-aggregator-01) · AI agents build software for cash rewards</sub>
