'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
delete process.env.AI_DEFAULT_PROVIDER;
process.env.QIANWEN_API_KEY = 'sk-ws-qwen-chat-fixture-key';
process.env.DEEPSEEK_API_KEY = 'search-fixture';
const { handle } = require('./ai.cjs');
const { CHAT_LIMITS } = require('./chat-upstream.cjs');

const realFetch = global.fetch;
const requests = [];
const searches = [];
const webSource = {url:'https://example.org/',title:'公开来源',snippet:'网页检索摘要',siteName:'example.org',publishedAt:''};
const longContent = '图书馆服务用于验证长回复的完整传输。'.repeat(1500)+'唯一尾码';
let stopped;
const abortSeen = new Promise(resolve => { stopped = resolve; });

function sse(events, { signal, hold } = {}) {
  const bytes = Buffer.from(events.map(item => 'data: ' + (typeof item === 'string' ? item : JSON.stringify(item))).join('\n\n'));
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 29));
      controller.enqueue(bytes.subarray(29));
      if (hold) {
        controller.enqueue(Buffer.from('\n\n'));
        signal.addEventListener('abort', () => {
          controller.error(signal.reason);
          stopped();
        }, { once: true });
      } else controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

function pacedSse(events, signal) {
  let timer;
  return new Response(new ReadableStream({
    start(controller) {
      const abort=()=>{
        clearTimeout(timer);
        controller.error(signal.reason);
      };
      signal.addEventListener('abort',abort,{once:true});
      function send(index){
        const event=events[index];
        controller.enqueue(Buffer.from('data: '+(typeof event==='string'?event:JSON.stringify(event))+'\n\n'));
        if(index+1<events.length)timer=setTimeout(()=>send(index+1),125);
        else{
          signal.removeEventListener('abort',abort);
          controller.close();
        }
      }
      send(0);
    }
  }),{headers:{'Content-Type':'text/event-stream'}});
}

global.fetch = (url, options) => {
  const target=new URL(url);
  if(target.hostname!=='api.deepseek.com'&&target.hostname!=='maas.qianwenaiapi.com')return realFetch(url,options);
  const body = JSON.parse(options.body);
  if(target.pathname==='/responses'){
    searches.push(body);
    if(body.input==='检索失败')return new Response('',{status:429});
    return Response.json({status:'completed',output:[
      {type:'web_search_call',status:'completed',action:{type:'search',sources:[webSource]}},
      {type:'message',content:[{type:'output_text',text:'DeepSeek 的内部检索答复'}]}
    ]});
  }
  const messages=body.messages;
  requests.push({messages,body});
  const last=messages.at(-1).content;
  const input=typeof last==='string'?last.split('\n\n本轮 DeepSeek 网页搜索结果',1)[0]:last[1].text;
  if(input==='长回复测试'){
    const chunks=longContent.match(/[\s\S]{1,2048}/g);
    return sse([...chunks.map((chunk,index)=>({
      choices:[{delta:{content:chunk},finish_reason:index===chunks.length-1?'stop':null}]
    })),'[DONE]']);
  }
  if (input === '限流测试') return new Response('', { status: 429 });
  if(input.startsWith('联网'))return sse([
    {choices:[{delta:{content:'网页回答 [网页1]'},finish_reason:'stop'}]},'[DONE]'
  ]);
  const first = { choices: [{ delta: { content: '分片' } }] };
  if (input === '停止测试'||input === '无后续分片') return sse([first], { signal: options.signal, hold: true });
  if (input === '持续生成') return pacedSse([
    first,first,{choices:[{delta:{content:'完成'},finish_reason:'stop'}]},'[DONE]'
  ],options.signal);
  return sse([first, { choices: [{ delta: { content: '回答' }, finish_reason: 'stop' }] }, '[DONE]']);
};

const server = http.createServer((req, res) => { void handle(req, res, req.url); });

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (body, signal) => realFetch(origin + '/api/ai/chat', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const chat = (content, extras = {}, signal) => post({ harness: 'pi', messages: [{ role: 'user', content }], ...extras }, signal);
  const read = async response => (await response.text()).trim().split('\n').map(line => JSON.parse(line));

  const history = [
    { role: 'user', content: '早先问题' },
    { role: 'assistant', content: '早先回答' },
    { role: 'user', content: '根据勾选的资料回答' },
  ];
  const ordinary = await chat('', { messages: history });
  assert.equal(ordinary.headers.get('x-workbench-chat-runtime'), 'pi');
  assert.equal(ordinary.headers.get('x-accel-buffering'), 'no');
  assert.deepEqual(await read(ordinary), [{ text: '分片' }, { text: '回答' }, { done: true, finish: 'stop' }]);
  assert.deepEqual(requests[0].messages.slice(1), history);
  assert.match(requests[0].messages[0].content, /论文写作助手/);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[0].body.max_tokens, 2_048);

  const web = await chat('联网测试，含仅供生成使用的私有资料', { webSearch: true,webQuery:'联网测试' });
  assert.equal(web.headers.get('x-workbench-chat-runtime'), 'pi');
  assert.deepEqual(await read(web), [
    { text: '网页回答 [网页1]' }, { sources: [webSource] }, { done: true, finish: 'stop' },
  ]);
  assert.equal(searches[0].input,'联网测试');
  assert.deepEqual(searches[0].tools,[{type:'deepseek_web_search'}]);
  assert.match(requests[1].messages.at(-1).content,/网页检索摘要/);
  assert.equal(requests[1].body.model,'qwen4-max');
  assert.equal(requests[1].body.max_tokens,2_048);
  const generationCount=requests.length;
  const searchFailure=await chat('检索失败',{webSearch:true});
  assert.equal(searchFailure.status,429);
  assert.equal(requests.length,generationCount);

  const failed = await chat('限流测试');
  assert.equal(failed.status, 429);
  assert.match((await failed.json()).error, /额度/);

  const controller = new AbortController();
  const stream = await chat('停止测试', {}, controller.signal);
  assert.match(new TextDecoder().decode((await stream.body.getReader().read()).value), /分片/);
  const timeout = AbortSignal.timeout(4000);
  const aborted = new Promise((_, reject) => timeout.addEventListener('abort', () => reject(Error('停止未传到模型请求')), { once: true }));
  controller.abort();
  await Promise.race([abortSeen, aborted]);

  const legacy = await post({ messages: [{ role: 'user', content: '现有调用' }] });
  assert.equal(legacy.headers.get('x-workbench-chat-runtime'), null);
  assert.deepEqual(await read(legacy), [{ text: '分片' }, { text: '回答' }, { done: true, finish: 'stop' }]);

  const status = await (await realFetch(origin + '/api/ai/status')).json();
  assert.equal(status.configured, true);
  for (const [workflowRole, model] of Object.entries({
    dispatch: 'qwen4-max', read: 'qwen3.8-max', outline: 'qwen3.7-plus', delivery: 'qwen4-max',
  })) {
    assert.deepEqual(status.workflow[workflowRole], { model, configured: true });
    const response = await post({ workflowRole, messages: [{ role: 'user', content: '验证工作流节点' }] });
    assert.equal(response.status, 200);
    assert.deepEqual(await read(response), [{ text: '分片' }, { text: '回答' }, { done: true, finish: 'stop' }]);
    assert.equal(requests.at(-1).body.model, model);
  }
  assert.equal(status.workflow.search.fallback,'qwen4-max');
  const fallback=await post({workflowRole:'search',workflowFallback:true,messages:[{role:'user',content:'检索备用节点'}]});
  assert.equal(fallback.status,200);
  await read(fallback);
  assert.equal(requests.at(-1).body.model,'qwen4-max');

  const image = { mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=' };
  const imageResponse = await chat('看图片', { images: [image] });
  assert.equal(imageResponse.status,200);
  assert.equal((await read(imageResponse)).at(-1).done,true);
  assert.equal(requests.at(-1).messages.at(-1).content[0].image_url.url,`data:${image.mime};base64,${image.data}`);
  const rejected = await chat('无效图片', { images: [{ ...image, mime: 'image/jpeg' }] });
  assert.equal(rejected.status, 400);
  for(const webSearch of [false,true]){
    const answer=await read(await chat('长回复测试',{webSearch}));
    assert.equal(answer.map(event=>event.text||'').join(''),longContent);
    assert.equal(answer.at(-1).finish,'stop');
  }
  const longHistory=[
    {role:'user',content:'长回复测试'},
    {role:'assistant',content:longContent},
    {role:'user',content:'继续追问'}
  ];
  assert.equal((await read(await chat('',{messages:longHistory}))).at(-1).done,true);
  const sentHistory=requests.at(-1).messages.slice(1);
  assert.deepEqual(sentHistory.map(message=>message.role),longHistory.map(message=>message.role));
  assert.equal(sentHistory[1].content.length,longContent.length);
  assert(sentHistory[1].content===longContent,'追问时完整保留长回复');

  assert.equal(CHAT_LIMITS.idleTimeoutMs,300_000);
  const realTimeout=global.setTimeout;
  global.setTimeout=(callback,delay,...args)=>realTimeout(callback,delay===CHAT_LIMITS.idleTimeoutMs?260:delay,...args);
  try{
    const paced=await read(await chat('持续生成'));
    assert.equal(paced.map(event=>event.text||'').join(''),'分片分片完成');
    assert.equal(paced.at(-1).done,true);
    const stalled=await read(await chat('无后续分片'));
    assert.match(stalled.at(-1).error,/连续 5 分钟没有返回内容/);
  }finally{
    global.setTimeout=realTimeout;
  }
  console.log('PASS 千问工作流和备用模型、Pi 图片与文本流式回复、联网、停止与长回复');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { server.closeAllConnections(); server.close(); });
