import { readFileSync } from 'node:fs';
import { convertRequest } from './lib/convert.ts';
const [route, model] = process.argv.slice(2);
let body;
try {
  body = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
} catch {
  console.error('Expected one JSON request on stdin.');
  process.exit(1);
}
try {
  console.log(JSON.stringify(convertRequest(route, model, body), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
