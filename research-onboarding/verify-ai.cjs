const base='http://127.0.0.1:8877', origin=base;
async function run(){
 const status=await (await fetch(base+'/api/ai/status')).json();console.log('状态',JSON.stringify(status));
 const foreign=await fetch(base+'/api/ai/chat',{method:'POST',headers:{'content-type':'application/json','origin':'http://example.com'},body:'{}'});console.log('跨来源拒绝',foreign.status);
 const res=await fetch(base+'/api/ai/chat',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({messages:[{role:'user',content:'请用一句话说明研究问题的作用。'}]})});const text=await res.text();const events=text.trim().split('\n').map(x=>JSON.parse(x));console.log('默认 AI 服务','状态',res.status,'文本字符',events.filter(x=>x.text).map(x=>x.text).join('').length,'结束',JSON.stringify(events.find(x=>x.done)||events.find(x=>x.error)||{}));
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
