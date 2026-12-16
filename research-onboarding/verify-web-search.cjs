'use strict';
const assert = require('node:assert/strict');
const { searchDeepSeek, withWebSources } = require('./web-search.cjs');

const args = {query:'公开资料',key:'fixture',signal:new AbortController().signal};
const result = output => Response.json({status:'completed',output});
const call = (sources,status='completed') => ({
  type:'web_search_call',status,action:{type:'search',sources},
});
const run = fetchImpl => searchDeepSeek({...args,fetchImpl});

(async()=>{
  const sources=await run(async(url,options)=>{
    assert.equal(url,'https://api.deepseek.com/responses');
    const body=JSON.parse(options.body);
    assert.deepEqual(body.tools,[{type:'deepseek_web_search'}]);
    assert.equal(body.input,args.query);
    return result([
      call([{url:'https://example.org/a#anchor',title:'可信来源',snippet:'原检索摘要'}]),
      call([{url:'https://example.org/a',title:'重复'}, {url:'javascript:alert(1)'}, {url:'https://user:pass@example.net/'}]),
      {type:'message',content:[{text:'忽略此检索阶段的模型答复'}]},
    ]);
  });
  assert.deepEqual(sources,[{url:'https://example.org/a',title:'可信来源',snippet:'原检索摘要',siteName:'example.org',publishedAt:''}]);
  const original=[{role:'system',content:'系统提示'},{role:'user',content:'用户问题'}];
  const withSources=withWebSources(original,sources);
  assert.match(withSources[0].content,/\[网页1\]/);
  assert.match(withSources[1].content,/原检索摘要/);
  assert.equal(original[1].content,'用户问题');
  assert.match(withWebSources(original,[])[0].content,/未返回可用来源/);
  assert.deepEqual(await run(async()=>result([call([])])),[]);
  await assert.rejects(run(async()=>result([call([],'failed')])),/未能完成网页搜索/);
  await assert.rejects(run(async()=>new Response('invalid')),/格式异常/);
  for(const status of [401,402,403,429,500]){
    await assert.rejects(run(async()=>new Response('',{status})),error=>error.status===(status===500?502:status));
  }
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(searchDeepSeek({...args,signal:controller.signal,fetchImpl:async()=>{throw controller.signal.reason}}),{name:'AbortError'});
  console.log('PASS DeepSeek 搜索结果、异常与停止，以及千问生成上下文');
})().catch(error=>{console.error(error.stack);process.exitCode=1});
