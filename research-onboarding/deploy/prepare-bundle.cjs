'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'tmp','server-preparation','bundle-'+Date.now());
fs.mkdirSync(path.join(out,'research-onboarding'),{recursive:true});
function copyDirectory(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ['tmp','node_modules'].includes(entry.name) || /\.bak|^tmp-|baseline-hashes/i.test(entry.name)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}
copyDirectory(path.join(root,'论文写作工作台-HTML版'),path.join(out,'论文写作工作台-HTML版'));
const backend=path.join(root,'research-onboarding');
const runtime=path.join(out,'research-onboarding');
const included=new Set();
function copyRuntime(name) {
  if (included.has(name)) return;
  included.add(name);
  const file=path.resolve(backend,name);
  if (!file.startsWith(backend+path.sep) || !/\.(cjs|mjs|ps1)$/.test(file)) throw Error('Unexpected dependency: '+name);
  const target=path.join(runtime,name);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(file,target);
  const code=fs.readFileSync(file,'utf8');
  for(const [,request] of code.matchAll(/(?:require|import)\(['"](\.{1,2}\/[^'"]+\.[cm]js)['"]\)/g)) {
    copyRuntime(path.relative(backend,path.resolve(path.dirname(file),request)));
  }
}
for(const name of ['server.cjs','runtime-check.cjs','ocr-windows.ps1']) copyRuntime(name);
for(const name of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml']) {
  fs.copyFileSync(path.join(backend,'pi-harness',name),path.join(runtime,'pi-harness',name));
}
copyDirectory(path.join(root,'research-onboarding','catalog-data'),path.join(out,'research-onboarding','catalog-data'));
fs.copyFileSync(path.join(__dirname,'package.json'),path.join(out,'research-onboarding','package.json'));
fs.copyFileSync(path.join(__dirname,'package-lock.json'),path.join(out,'research-onboarding','package-lock.json'));
fs.copyFileSync(path.join(__dirname,'zhixu-workbench.service.example'),path.join(out,'zhixu-workbench.service.example'));
fs.copyFileSync(path.join(__dirname,'服务器运行准备.md'),path.join(out,'服务器运行准备.md'));
let files=[];function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())walk(p);else{if(/(?:apikey|密钥|\.env|\.pem|\.key)$/i.test(entry.name))throw Error('拒绝打包疑似密钥文件：'+entry.name);const bytes=fs.readFileSync(p);files.push({path:path.relative(out,p).replaceAll('\\','/'),sha256:crypto.createHash('sha256').update(bytes).digest('hex')})}}}walk(out);fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),files},null,2));console.log(JSON.stringify({bundle:out,files:files.length,checkedFileNames:true}));
