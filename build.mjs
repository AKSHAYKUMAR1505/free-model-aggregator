import {stripTypeScriptTypes} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
for(const dir of ['dist','docs']) mkdirSync(dir,{recursive:true});
for(const name of ['record','wire','convert']){
  const src=readFileSync('lib/'+name+'.ts','utf8').replaceAll('\r','');
  const js=stripTypeScriptTypes(src,{mode:'transform'}).replaceAll(".ts'",".mjs'").replaceAll('.ts"', '.mjs"');
  for(const dir of ['docs','dist']) writeFileSync(dir+'/'+name+'.mjs',js);
}
for(const file of ['router.mjs','adapters.mjs','config.mjs','state.mjs','doctor.mjs','proxy.mjs','cli.mjs']) writeFileSync('dist/'+file,readFileSync(file,'utf8').replaceAll('\r',''));
