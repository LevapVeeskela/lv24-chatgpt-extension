const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const manifest=JSON.parse(read('package.json'));
test('Activity Bar container IDs satisfy VS Code manifest constraints and map to views',()=>{
 const containers=manifest.contributes.viewsContainers?.activitybar??[];
 assert.ok(containers.length>0,'No Activity Bar container is declared.');
 for(const container of containers){
  assert.equal(typeof container.id,'string');
  assert.match(container.id,/^[A-Za-z0-9_-]+$/,'Unsupported Activity Bar container ID: '+container.id);
  assert.ok(manifest.contributes.views?.[container.id],'No views registered for container '+container.id);
 }
});
test('Desktop response timeout defaults to 15 minutes and stays within the supported range',()=>{
 const timeout=manifest.contributes.configuration.properties['lv24.desktop.timeoutSeconds'];
 assert.equal(timeout.default,900);
 assert.equal(timeout.minimum,30);
 assert.equal(timeout.maximum,1800);
});
test('manifest localization covers every referenced key in English, Russian and Chinese',()=>{
 const refs=new Set();
 function walk(v){if(typeof v==='string'){const match=v.match(/^%([^%]+)%$/);if(match)refs.add(match[1]);}else if(v&&typeof v==='object')Object.values(v).forEach(walk);}
 walk(manifest);
 assert.ok(refs.has('extension.name')&&refs.has('extension.description'));
 for(const f of ['package.nls.json','package.nls.ru.json','package.nls.zh-cn.json']){
  const strings=JSON.parse(read(f));
  for(const key of refs)assert.ok(typeof strings[key]==='string'&&strings[key].trim(),f+': missing '+key);
  assert.deepEqual(Object.keys(strings).sort(),[...refs].sort());
 }
});
test('icon is a valid square PNG of at least 128 pixels',()=>{
 const b=fs.readFileSync(path.join(root,manifest.icon));
 assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(b.subarray(12,16).toString(),'IHDR');
 assert.equal(b.readUInt32BE(16),b.readUInt32BE(20));
 assert.ok(b.readUInt32BE(16)>=128);
});
test('localized README files reference current VSIX and exist with agent docs',()=>{
 for(const f of ['README.md','README.ru.md','README.zh-CN.md']){
  const doc=read(f);
  assert.ok(doc.includes('lv24-chatgpt-extension-'+manifest.version+'.vsix'));
  for(const match of doc.matchAll(/\]\(([^)]+)\)/g)){
   const target=match[1];
   if(!target.startsWith('http')&&!target.startsWith('#'))assert.ok(fs.existsSync(path.join(root,target)),f+': '+target);
  }
 }
 for(const f of ['AGENTS.md','AGENTS.ru.md','AGENTS.zh-CN.md','llms.txt','CHANGELOG.md'])assert.ok(read(f).trim().length>200);
 assert.equal(JSON.parse(read('package-lock.json')).version,manifest.version);
 assert.equal(manifest.private,true);assert.equal(manifest.license,'Apache-2.0');
 assert.equal(manifest.author.name,'Levap Veeskela');
 assert.equal(JSON.parse(read('package-lock.json')).packages[''].license,'Apache-2.0');
 assert.match(read('LICENSE'),/Version 2\.0, January 2004/);
 assert.match(read('NOTICE'),/Copyright 2026 Levap Veeskela/);
});
