# Your first conversion fix

You can run the converter and tests with Node.js 24 without a provider account, paid credits or a model download.

## Find an example

Pick an [open starter issue](https://github.com/AryanPatelx/free-model-aggregator/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or bring a small example you found in the [browser demo](https://aryanpatelx.github.io/free-model-aggregator/). Check [open pull requests](https://github.com/AryanPatelx/free-model-aggregator/pulls) for overlap. If someone is already working on it, a second test case or a review can help.

Issues labeled `good first issue` (and `first-time-contributors-only`) are reserved for first-time contributors to this repository so newcomers always have a clean entry point. Returning contributors are welcome on any intermediate `help wanted` issue (such as #10, #16, #19, #25, or #56) or new bug reports.

For example, select OpenAI → Gemini and load this request using synthetic data.

```json
{"messages":[{"role":"user","content":"Name a moon"}],"n":3,"temperature":0.4}
```

Check that `generationConfig.candidateCount` is 3 and `generationConfig.temperature` is 0.4. This is a working example from [merged PR #54](https://github.com/AryanPatelx/free-model-aggregator/pull/54). For your own fix, copy a failing example from an open issue and turn it into a regression test. Use synthetic data and remove keys, headers and private messages before sharing examples.

## Work locally

Fork the repo, clone your fork and create a topic branch. From the repository root, run the baseline tests.

```sh
node --test
```

| Area | Start here | Test file |
| --- | --- | --- |
| Message fields, tool calls and streams | lib/wire.ts | convert.test.mjs |
| Request validation | lib/convert.ts | convert.test.mjs |
| Simulated catalog parsing | lib/providers.ts | providers.test.mjs |
| Live provider selection and fallback | router.mjs | router.test.mjs |

Add a regression test that fails on the original code. Include a boundary case, such as an omitted field or an explicit zero. Stub provider calls and restore the stub after the test. Keep keys, private chat text and user files out of commits and issue reports.

Use Node 24.13.0 for the build so generated files match CI.

```sh
node --test
node build.mjs
git diff --check
git status --short
```

Include relevant generated changes in dist and docs. Edit their source modules rather than the generated copies. In your PR, link the issue, show what changed for the example and mention what you tested. Disclose AI assistance and review the patch yourself.

## Other ways to help

If you have an unexpected result but no fix, [open an issue](https://github.com/AryanPatelx/free-model-aggregator/issues/new) with the conversion direction, a minimal synthetic input, expected output and actual output. For CLI reports include your Node version.