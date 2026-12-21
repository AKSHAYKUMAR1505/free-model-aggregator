import {convertRequest} from './convert.mjs';
const [route,model,input,output,copy,status,target,sample,clear]=
  'route model input output copy status target sample clear'.split(' ').map(id=>document.getElementById(id));
function render(){
  output.value='';
  status.className='';
  const gemini=route.value==='openai-to-gemini';
  target.hidden=gemini;
  try {
    if (!input.value.trim()) throw Error('Paste a JSON request or load an example.');
    const result=convertRequest(route.value,gemini?'gemini':model.value,JSON.parse(input.value));
    output.value=JSON.stringify(result,null,2);
    status.textContent=gemini?'Converted locally. Gemini specifies the model in the endpoint URL.':'Converted locally. Check the fields before use.';
  } catch(e){
    status.className='bad';
    status.textContent=e instanceof SyntaxError?'Invalid JSON. Check quotes and commas.':e.message;
  }
  copy.disabled=!output.value;
}
function example(){
  const system='Write short, plain answers.';
  const messages=[{role:'user',content:'Why do leaves change color?'}];
  const data=route.value==='anthropic-to-openai'?{system,messages}:{messages:[{role:'system',content:system},...messages]};
  input.value=JSON.stringify({...data,max_tokens:160,temperature:0.3},null,2);
  render();
}
let previous=route.value;
route.onchange=()=>{
  if(previous.startsWith('anthropic')!==route.value.startsWith('anthropic')){
    status.className='bad';
    status.textContent='Input format changed. Load an example or edit the request.';
    output.value=''; copy.disabled=true;
    target.hidden=route.value==='openai-to-gemini';
  }else render();
  previous=route.value;
};
input.oninput=model.oninput=render;
sample.onclick=example;
clear.onclick=()=>{input.value='';render();input.focus()};
copy.onclick=async()=>{
  try {await navigator.clipboard.writeText(output.value);status.textContent='Copied JSON.'}
  catch {output.select();status.textContent='Press Ctrl+C or ⌘C to copy the selected text.'}
};
example();
