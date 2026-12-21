#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {catalog,createRouter} from './router.mjs';
const [cmd,...args]=process.argv.slice(2);
try {
  if (!cmd || cmd==='--help') {
    console.log(`fma models ollama|openrouter [model ...]
fma chat source/model [fallback ...]   < prompt.txt
fma openai-to-anthropic|openai-to-gemini|anthropic-to-openai model < request.json
Only chat sends your text. Each named fallback can receive the same prompt.`);
  } else if (cmd==='models') {
    const rows=await catalog(args[0]);
    console.log(JSON.stringify(rows.filter(r=>args.length===1 || args.slice(1).includes(r.model)),null,2));
  } else if (cmd==='chat') {
    const answer=await createRouter()(args,readFileSync(0,'utf8'));
    console.log(JSON.stringify(answer,null,2));
  } else {
    const {convertRequest}=await import('./convert.mjs');
    let input;
    try { input=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')); }
    catch { throw Error('Expected a JSON request on stdin.'); }
    console.log(JSON.stringify(convertRequest(cmd,args[0],input),null,2));
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Malformed provider response.' : error.message);
  process.exitCode=1;
}
