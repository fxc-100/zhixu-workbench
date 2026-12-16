const assert = require('node:assert/strict');

process.env.QIANWEN_API_KEY='sk-ws-qwen-review-fixture-key';
process.env.DEEPSEEK_API_KEY='deepseek-review-fixture';
const ids=['question','structure','evidence','methods','consistency'];
const text='研究对象是大学生。\n结论描述了全体居民。';
let failure='';
const payloads=[];
global.fetch=async (url,options)=>{
  const payload=JSON.parse(options.body);
  const qwen=payload.model==='qwen4-max';
  assert.equal(url,qwen?'https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions':'https://api.deepseek.com/chat/completions');
  assert.equal(options.headers.Authorization,qwen?'Bearer sk-ws-qwen-review-fixture-key':'Bearer deepseek-review-fixture');
  if(qwen){
    assert.equal(payload.enable_thinking,false);
    assert.equal(payload.response_format.type,'json_schema');
    assert.equal(payload.response_format.json_schema.schema.properties.items.minItems,ids.length);
  }else{
    assert.deepEqual(payload.thinking,{type:'disabled'});
    assert.equal(payload.response_format.type,'json_object');
  }
  payloads.push(payload);
  if(failure==='both'||failure===payload.model)throw Error('模拟失败');
  const items=ids.map(id=>({
    id,
    status:id==='evidence'?'clear':id==='methods'?'not_applicable':
      id==='question'&&!qwen?'clear':'issue',
    reason:'待核对',
    findings:id==='evidence'||id==='methods'?[]:[{
      quote:id==='structure'?'虚构引文':'研究对象是大学生',
      relatedQuote:'结论描述了全体居民',reason:'核对研究范围',suggestion:'将结论限定为样本范围'
    }]
  }));
  if(failure==='incomplete'&&!qwen)items.pop();
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(qwen?items:{items})}}]}));
};

const review=require('./review-checklist.cjs');
async function run(notes){
  const req={method:'POST',headers:{
    host:'127.0.0.1:8766',origin:'http://127.0.0.1:8766','content-type':'application/json'
  },socket:{remoteAddress:'127.0.0.1'},async *[Symbol.asyncIterator](){
    const bytes=Buffer.from(JSON.stringify({text,notes}));
    for(let i=0;i<bytes.length;i+=5)yield bytes.subarray(i,i+5);
  }};
  let status,result;
  const res={writeHead(value){status=value;},end(value){result=JSON.parse(value);}};
  await review.handle(req,res,'/api/review/run');
  return {status,result};
}

(async()=>{
  const full=await run('导师要求明确研究范围');
  assert.equal(review.config.crossCheck,true);
  assert.equal(full.status,200);
  assert.equal(full.result.version,'review-2.1');
  assert.deepEqual(full.result.items.map(item=>item.id),ids);
  assert.deepEqual(full.result.models,['qwen4-max','deepseek-v4-pro']);
  assert.equal(full.result.items[0].status,'disputed');
  assert.equal(full.result.items[0].primary.status,'issue');
  assert.equal(full.result.items[0].secondary.status,'clear');
  assert.equal(full.result.items[0].findings.length,1);
  assert.equal(full.result.items[1].primary.findings[0].anchor,null);
  assert.equal(full.result.items[1].secondary.findings[0].anchor,null);
  assert.equal(full.result.items[1].status,'unconfirmed');
  assert.equal(full.result.items[2].status,'unconfirmed');
  assert.equal(full.result.items[3].status,'not_applicable');
  assert.equal(full.result.items[4].findings[0].related.offset,text.indexOf('结论'));
  assert.deepEqual(payloads.map(payload=>payload.model),full.result.models);
  assert.deepEqual(payloads[0].messages,payloads[1].messages);
  assert(payloads[0].messages[0].content.includes(JSON.stringify({notes:'导师要求明确研究范围',text})));
  for(const [failedModel, missing] of [['deepseek-v4-pro','secondary'],['qwen4-max','primary'],['incomplete','secondary']]){
    failure=failedModel;
    const partial=await run('');
    assert.equal(partial.status,200);
    assert.equal(partial.result.errors.length,1);
    assert(partial.result.items.every(item=>item[missing]===null&&item.status==='unconfirmed'));
  }
  failure='both';
  assert.equal((await run('')).status,502);
  console.log('PASS 双模型交叉审阅、意见分歧、原文定位与部分失败');
})().catch(error=>{console.error(error);process.exitCode=1;});
