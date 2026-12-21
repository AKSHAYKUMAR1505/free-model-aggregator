import { readFileSync } from 'node:fs';
import { openAIToAnthropicRequest, openAIToGeminiRequest, anthropicToOpenAI } from './lib/wire.ts';

const routes = new Map([
  ['openai-to-anthropic', openAIToAnthropicRequest],
  ['openai-to-gemini', openAIToGeminiRequest],
  ['anthropic-to-openai', anthropicToOpenAI],
]);
const [route, model] = process.argv.slice(2);
const convert = routes.get(route);
if (!convert || !model?.trim()) {
  console.error('Usage: node convert.ts <' + [...routes.keys()].join('|') + '> <target-model> < request.json');
  process.exit(1);
}
let body;
try {
  body = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
} catch {
  console.error('Expected one JSON request on stdin.');
  process.exit(1);
}
const roles = route.startsWith('anthropic') ? ['user','assistant'] : ['system','user','assistant','tool'];
if (!Array.isArray(body?.messages) || !body.messages.length ||
    !body.messages.every(m => roles.includes(m?.role) &&
      (typeof m.content === 'string' || Array.isArray(m.content) ||
       (m.role === 'assistant' && m.tool_calls?.length)))) {
  console.error('Expected a nonempty messages array with supported roles and content.');
  process.exit(1);
}
if (route.startsWith('openai-') && body.max_completion_tokens != null) {
  if (!Number.isSafeInteger(body.max_completion_tokens) || body.max_completion_tokens <= 0 ||
      (body.max_tokens != null && body.max_tokens !== body.max_completion_tokens)) {
    console.error('Expected a positive max_completion_tokens without conflicting max_tokens.');
    process.exit(1);
  }
  body.max_tokens = body.max_completion_tokens;
}
if (route === 'openai-to-gemini') {
  const hasRemoteImage = body.messages.some(m =>
    Array.isArray(m.content) && m.content.some(part => {
      if (part?.type !== 'image_url') return false;
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      return typeof url === 'string' && !/^data:/i.test(url);
    }),
  );
  if (hasRemoteImage) {
    console.error('Remote image URLs are not supported on the openai-to-gemini route; use an inline data: image.');
    process.exit(1);
  }
}
console.log(JSON.stringify(convert(body, model), null, 2));
