import { convertRequest } from './convert.mjs';
import {
  anthropicToOpenAI,
  openAIToAnthropicRequest,
  anthropicSSEToOpenAI,
  geminiSSEToOpenAI,
} from './wire.mjs';

const $ = (id) => document.getElementById(id);

// Keep all original converter IDs intact
const [route, model, input, output, copy, status, target, sample, clear] =
  'route model input output copy status target sample clear'.split(' ').map($);

const copyCurlBtn = $('copy-curl');
const sampleToolsBtn = $('sample-tools');
const diffToggle = $('diff-toggle');
const diffPanel = $('diff-panel');
const diffSubtitle = $('diff-subtitle');
const diffSummary = $('diff-summary');
const diffNote = $('diff-note');
const diffTableWrap = $('diff-table-wrap');
const diffBody = $('diff-body');

// Tabs
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = [...document.querySelectorAll('[role="tabpanel"]')];

function activateTab(tab, moveFocus = false) {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    const panel = panels.find((p) => p.id === t.getAttribute('aria-controls'));
    if (panel) panel.hidden = !selected;
  }
  if (moveFocus) tab.focus();
}

for (const tab of tabs) {
  tab.addEventListener('click', () => activateTab(tab));
  tab.addEventListener('keydown', (event) => {
    const idx = tabs.indexOf(tab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next !== -1) {
      event.preventDefault();
      activateTab(tabs[next], true);
    }
  });
}

// Helpers
async function copyText(text, fallbackEl, statusEl, okMessage) {
  try {
    await navigator.clipboard.writeText(text);
    statusEl.className = 'status';
    statusEl.textContent = okMessage;
    return true;
  } catch {
    if (fallbackEl && typeof fallbackEl.select === 'function') fallbackEl.select();
    statusEl.className = 'status';
    statusEl.textContent = 'Press Ctrl+C or ⌘C to copy the selected text.';
    return false;
  }
}

function stableStringify(value) {
  if (value === undefined) return '—';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function formatCell(value) {
  if (value === undefined) return '—';
  const raw = JSON.stringify(value, null, 2);
  return raw.length > 260 ? `${raw.slice(0, 257)}…` : raw;
}

function shellQuote(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function makeBadge(label, variant) {
  const span = document.createElement('span');
  span.className = `badge badge-${variant}`;
  span.textContent = label;
  return span;
}

// Tab 1: Round-trip diff
function computeRoundTrip(parsed, currentRoute, targetModel) {
  if (currentRoute === 'openai-to-anthropic') {
    const mid = openAIToAnthropicRequest(parsed, targetModel);
    return {
      label: 'OpenAI → Anthropic → OpenAI',
      roundTrip: anthropicToOpenAI(mid, targetModel),
    };
  }
  if (currentRoute === 'anthropic-to-openai') {
    const mid = anthropicToOpenAI(parsed, targetModel);
    return {
      label: 'Anthropic → OpenAI → Anthropic',
      roundTrip: openAIToAnthropicRequest(mid, targetModel),
    };
  }
  return null;
}

function renderDiff(parsed) {
  diffBody.textContent = '';
  diffSummary.textContent = '';

  const currentRoute = route.value;
  if (currentRoute === 'openai-to-gemini') {
    diffSubtitle.textContent = 'OpenAI → Gemini';
    diffNote.hidden = false;
    diffNote.textContent =
      'Round-trip diff is available for OpenAI ↔ Anthropic routes. No reverse Gemini request converter is exported from wire.mjs yet.';
    diffTableWrap.hidden = true;
    return;
  }

  diffSubtitle.textContent =
    currentRoute === 'openai-to-anthropic'
      ? 'OpenAI → Anthropic → OpenAI'
      : 'Anthropic → OpenAI → Anthropic';

  if (!parsed) {
    diffNote.hidden = false;
    diffNote.textContent = 'Provide a valid JSON request above to inspect round-trip field changes.';
    diffTableWrap.hidden = true;
    return;
  }

  const targetModel = model.value.trim() || 'example-model';
  const result = computeRoundTrip(parsed, currentRoute, targetModel);
  if (!result) return;

  diffNote.hidden = true;
  diffTableWrap.hidden = false;

  const keys = [...new Set([...Object.keys(parsed), ...Object.keys(result.roundTrip)])];
  const counts = { preserved: 0, changed: 0, dropped: 0, added: 0 };

  for (const key of keys) {
    const hasIn = Object.hasOwn(parsed, key);
    const hasOut = Object.hasOwn(result.roundTrip, key);
    let fieldStatus = 'preserved';
    if (hasIn && !hasOut) fieldStatus = 'dropped';
    else if (!hasIn && hasOut) fieldStatus = 'added';
    else if (stableStringify(parsed[key]) !== stableStringify(result.roundTrip[key])) {
      fieldStatus = 'changed';
    }
    counts[fieldStatus] += 1;

    const tr = document.createElement('tr');
    const tdKey = document.createElement('td');
    tdKey.className = 'diff-key';
    tdKey.textContent = key;

    const tdIn = document.createElement('td');
    tdIn.className = 'diff-val';
    tdIn.textContent = hasIn ? formatCell(parsed[key]) : '—';

    const tdOut = document.createElement('td');
    tdOut.className = 'diff-val';
    tdOut.textContent = hasOut ? formatCell(result.roundTrip[key]) : '—';

    const tdStatus = document.createElement('td');
    tdStatus.append(makeBadge(fieldStatus, fieldStatus));

    tr.append(tdKey, tdIn, tdOut, tdStatus);
    diffBody.append(tr);
  }

  for (const kind of ['preserved', 'changed', 'dropped', 'added']) {
    if (counts[kind] > 0 || kind !== 'added') {
      diffSummary.append(makeBadge(`${counts[kind]} ${kind}`, kind));
    }
  }
}

let lastParsed = null;

function render() {
  output.value = '';
  status.className = 'status';
  lastParsed = null;

  const gemini = route.value === 'openai-to-gemini';
  target.hidden = gemini;

  try {
    if (!input.value.trim()) throw Error('Paste a JSON request or load an example.');
    const parsed = JSON.parse(input.value);
    const result = convertRequest(route.value, gemini ? 'gemini' : model.value, parsed);
    lastParsed = parsed;
    output.value = JSON.stringify(result, null, 2);
    status.textContent = gemini
      ? 'Converted locally. Gemini specifies the model in the endpoint URL.'
      : 'Converted locally. Check the fields before use.';
  } catch (e) {
    status.className = 'status bad';
    status.textContent =
      e instanceof SyntaxError ? 'Invalid JSON. Check quotes and commas.' : e.message;
  }

  copy.disabled = !output.value;
  copyCurlBtn.disabled = !lastParsed;
  renderDiff(lastParsed);
}

function example() {
  const system = 'Write short, plain answers.';
  const messages = [{ role: 'user', content: 'Why do leaves change color?' }];
  const data =
    route.value === 'anthropic-to-openai'
      ? { system, messages }
      : { messages: [{ role: 'system', content: system }, ...messages] };
  input.value = JSON.stringify({ ...data, max_tokens: 160, temperature: 0.3 }, null, 2);
  render();
}

function toolExample() {
  if (route.value === 'anthropic-to-openai') {
    input.value = JSON.stringify(
      {
        system: 'Use the weather tool when asked about weather.',
        messages: [
          { role: 'user', content: 'Weather in Tokyo?' },
          {
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'call_1',
                name: 'get_weather',
                input: { city: 'Tokyo' },
              },
            ],
          },
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'call_1',
                content: '22C, clear',
              },
            ],
          },
        ],
        tools: [
          {
            name: 'get_weather',
            description: 'Return current weather for a city.',
            input_schema: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
            },
          },
        ],
        tool_choice: { type: 'auto', disable_parallel_tool_use: true },
        max_tokens: 256,
        temperature: 0.2,
      },
      null,
      2,
    );
  } else {
    input.value = JSON.stringify(
      {
        messages: [
          { role: 'system', content: 'Use the weather tool when asked about weather.' },
          { role: 'user', content: 'Weather in Tokyo?' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: { name: 'get_weather', arguments: '{"city":"Tokyo"}' },
              },
            ],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '22C, clear' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'get_weather',
              description: 'Return current weather for a city.',
              parameters: {
                type: 'object',
                properties: { city: { type: 'string' } },
                required: ['city'],
              },
            },
          },
        ],
        tool_choice: 'auto',
        parallel_tool_calls: false,
        max_tokens: 256,
        temperature: 0.2,
        seed: 42,
      },
      null,
      2,
    );
  }
  render();
}

let previous = route.value;
route.onchange = () => {
  if (previous.startsWith('anthropic') !== route.value.startsWith('anthropic')) {
    status.className = 'status bad';
    status.textContent = 'Input format changed. Load an example or edit the request.';
    output.value = '';
    lastParsed = null;
    copy.disabled = true;
    copyCurlBtn.disabled = true;
    target.hidden = route.value === 'openai-to-gemini';
    renderDiff(null);
  } else {
    render();
  }
  previous = route.value;
};

input.oninput = model.oninput = render;
sample.onclick = example;
sampleToolsBtn.onclick = toolExample;
clear.onclick = () => {
  input.value = '';
  render();
  input.focus();
};

copy.onclick = () => copyText(output.value, output, status, 'Copied JSON.');

copyCurlBtn.onclick = () => {
  if (!lastParsed) return;
  const endpoint = route.value.startsWith('anthropic')
    ? 'http://127.0.0.1:4141/v1/messages'
    : 'http://127.0.0.1:4141/v1/chat/completions';
  const cmd = [
    `curl ${endpoint}`,
    '  -H "Content-Type: application/json"',
    `  -d ${shellQuote(JSON.stringify(lastParsed))}`,
  ].join(' \\\n');
  copyText(cmd, output, status, `Copied curl command for ${endpoint}.`);
};

diffToggle.onclick = () => {
  const expanded = diffToggle.getAttribute('aria-expanded') === 'true';
  diffToggle.setAttribute('aria-expanded', String(!expanded));
  diffPanel.hidden = expanded;
};

example();

// Tab 2: SSE Stream Simulator
const sseFormat = $('sse-format');
const sseModel = $('sse-model');
const sseSampleText = $('sse-sample-text');
const sseSampleTool = $('sse-sample-tool');
const sseRun = $('sse-run');
const sseInput = $('sse-input');
const sseClear = $('sse-clear');
const sseCopy = $('sse-copy');
const sseSummary = $('sse-summary');
const sseCards = $('sse-cards');
const sseOutput = $('sse-output');
const sseStatus = $('sse-status');

const SSE_SAMPLES = {
  anthropic: {
    text: [
      'event: message_start',
      'data: {"type":"message_start","message":{"id":"msg_demo","usage":{"input_tokens":18,"output_tokens":0}}}',
      '',
      'event: content_block_start',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Leaves turn "}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"gold and red as chlorophyll fades."}}',
      '',
      'event: content_block_stop',
      'data: {"type":"content_block_stop","index":0}',
      '',
      'event: message_delta',
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}',
      '',
      'event: message_stop',
      'data: {"type":"message_stop"}',
    ].join('\n'),
    tool: [
      'event: message_start',
      'data: {"type":"message_start","message":{"id":"msg_tool","usage":{"input_tokens":42,"output_tokens":0}}}',
      '',
      'event: content_block_start',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"city\\":\\""}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"Tokyo\\"}"}}',
      '',
      'event: content_block_stop',
      'data: {"type":"content_block_stop","index":0}',
      '',
      'event: message_delta',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":19}}',
      '',
      'event: message_stop',
      'data: {"type":"message_stop"}',
    ].join('\n'),
  },
  gemini: {
    text: [
      'data: {"candidates":[{"index":0,"content":{"role":"model","parts":[{"text":"Leaves turn "}]}}]}',
      '',
      'data: {"candidates":[{"index":0,"content":{"role":"model","parts":[{"text":"gold and red as chlorophyll fades."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":18,"candidatesTokenCount":12,"totalTokenCount":30}}',
    ].join('\n'),
    tool: [
      'data: {"candidates":[{"index":0,"content":{"role":"model","parts":[{"functionCall":{"id":"call_tokyo","name":"get_weather","args":{"city":"Tokyo"}}}]}}]}',
      '',
      'data: {"candidates":[{"index":0,"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":42,"candidatesTokenCount":15,"totalTokenCount":57}}',
    ].join('\n'),
  },
};

function makeSSEStream(raw) {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const payload = normalized.trim()
    ? normalized.endsWith('\n\n')
      ? normalized
      : `${normalized.replace(/\n*$/, '')}\n\n`
    : '';
  return new ReadableStream({
    start(controller) {
      if (payload) controller.enqueue(new TextEncoder().encode(payload));
      controller.close();
    },
  });
}

function renderChunkCard(frameText, index) {
  const line = frameText
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('data:'));
  if (!line) return null;

  const dataStr = line.slice(5).trim();
  const card = document.createElement('div');
  card.className = 'chunk-card';

  const head = document.createElement('div');
  head.className = 'chunk-head';
  const idxEl = document.createElement('span');
  idxEl.className = 'chunk-index';
  idxEl.textContent = `#${index}`;
  head.append(idxEl);

  if (dataStr === '[DONE]') {
    head.append(makeBadge('[DONE]', 'done'));
    card.append(head);
    return { card, finish: null, usage: null, done: true };
  }

  let chunk;
  try {
    chunk = JSON.parse(dataStr);
  } catch {
    head.append(makeBadge('unparsed', 'dropped'));
    const body = document.createElement('div');
    body.className = 'chunk-body';
    body.textContent = dataStr;
    card.append(head, body);
    return { card, finish: null, usage: null, done: false };
  }

  const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
  const delta = choice?.delta ?? {};
  const bodyLines = [];

  if (delta.role) {
    head.append(makeBadge(`role: ${delta.role}`, 'role'));
  }
  if (typeof delta.content === 'string' && delta.content !== '') {
    head.append(makeBadge('text', 'text'));
    bodyLines.push(delta.content);
  }
  if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
    head.append(makeBadge('tool_call', 'tool_call'));
    for (const tc of delta.tool_calls) {
      const fn = tc.function ?? {};
      const label = [
        `idx=${tc.index ?? 0}`,
        tc.id ? `id=${tc.id}` : '',
        fn.name ? `name=${fn.name}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const args = typeof fn.arguments === 'string' ? fn.arguments : '';
      bodyLines.push(args ? `${label}\nargs: ${args}` : label);
    }
  }
  if (choice?.finish_reason) {
    head.append(makeBadge(`finish: ${choice.finish_reason}`, 'finish'));
  }
  if (chunk.usage) {
    const u = chunk.usage;
    head.append(makeBadge('usage', 'usage'));
    bodyLines.push(
      `prompt=${u.prompt_tokens ?? 0} completion=${u.completion_tokens ?? 0} total=${u.total_tokens ?? 0}`,
    );
  }

  card.append(head);
  if (bodyLines.length > 0) {
    const body = document.createElement('div');
    body.className = 'chunk-body';
    body.textContent = bodyLines.join('\n');
    card.append(body);
  }

  return {
    card,
    finish: choice?.finish_reason ?? null,
    usage: chunk.usage ?? null,
    done: false,
  };
}

let simSeq = 0;

async function simulateSSE() {
  const runId = ++simSeq;
  sseCards.textContent = '';
  sseOutput.value = '';
  sseSummary.textContent = '';
  sseStatus.className = 'status';

  const raw = sseInput.value;
  if (!raw.trim()) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Paste raw SSE frames on the left or load a synthetic sample.';
    sseCards.append(empty);
    sseCopy.disabled = true;
    sseStatus.textContent = 'Waiting for SSE input.';
    return;
  }

  const fmt = sseFormat.value;
  const modelName = sseModel.value.trim() || 'example-model';
  const converter = fmt === 'gemini' ? geminiSSEToOpenAI : anthropicSSEToOpenAI;

  try {
    let combined = '';
    for await (const chunk of converter(makeSSEStream(raw), modelName)) {
      if (runId !== simSeq) return;
      combined += chunk;
    }

    sseOutput.value = combined;
    sseCopy.disabled = !combined;

    const frames = combined.split('\n\n').filter((f) => f.trim());
    let chunkCount = 0;
    let finishReason = null;
    let lastUsage = null;
    let hasDone = false;

    for (const frame of frames) {
      const parsed = renderChunkCard(frame, chunkCount + 1);
      if (!parsed) continue;
      chunkCount += 1;
      if (parsed.finish) finishReason = parsed.finish;
      if (parsed.usage) lastUsage = parsed.usage;
      if (parsed.done) hasDone = true;
      sseCards.append(parsed.card);
    }

    if (chunkCount === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No OpenAI SSE chunks emitted. Check frame formatting (blank line between events and JSON after data:).';
      sseCards.append(empty);
      sseStatus.className = 'status bad';
      sseStatus.textContent = 'No valid upstream SSE events found.';
      return;
    }

    const parts = [`${chunkCount} frame${chunkCount === 1 ? '' : 's'}`];
    if (finishReason) parts.push(`finish: ${finishReason}`);
    if (lastUsage) {
      parts.push(
        `tokens: ${lastUsage.prompt_tokens ?? 0} in / ${lastUsage.completion_tokens ?? 0} out (${lastUsage.total_tokens ?? 0} total)`,
      );
    }
    if (hasDone) parts.push('[DONE]');
    sseSummary.textContent = parts.join(' · ');
    sseStatus.textContent = `Simulated locally using ${fmt === 'gemini' ? 'geminiSSEToOpenAI' : 'anthropicSSEToOpenAI'}.`;
  } catch (e) {
    if (runId !== simSeq) return;
    sseStatus.className = 'status bad';
    sseStatus.textContent = e?.message || 'Failed to simulate SSE stream.';
  }
}

function loadSSESample(kind) {
  sseInput.value = SSE_SAMPLES[sseFormat.value][kind];
  simulateSSE();
}

sseFormat.onchange = () => loadSSESample('text');
sseSampleText.onclick = () => loadSSESample('text');
sseSampleTool.onclick = () => loadSSESample('tool');
sseRun.onclick = simulateSSE;
sseInput.oninput = simulateSSE;
sseModel.oninput = simulateSSE;
sseClear.onclick = () => {
  sseInput.value = '';
  simulateSSE();
  sseInput.focus();
};
sseCopy.onclick = () => copyText(sseOutput.value, sseOutput, sseStatus, 'Copied OpenAI SSE output.');

loadSSESample('text');

// Tab 3: Quickstart snippet copy buttons
const qsStatus = $('qs-status');
for (const btn of document.querySelectorAll('[data-copy-target]')) {
  btn.addEventListener('click', async () => {
    const codeEl = $(btn.getAttribute('data-copy-target'));
    if (!codeEl) return;
    const copied = await copyText(codeEl.textContent, null, qsStatus, 'Copied snippet.');
    if (copied) {
      const prev = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => {
        btn.textContent = prev;
      }, 1400);
    }
  });
}
