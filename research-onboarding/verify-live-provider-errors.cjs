'use strict';
const {searchDeepSeek}=require('./web-search.cjs');

(async()=>{
  for(const mode of ['invalid-key','short-deadline']){
    const signal=mode==='short-deadline'?AbortSignal.timeout(1):AbortSignal.timeout(15000);
    try{
      await searchDeepSeek({signal,key:'invalid-key-for-isolated-test',query:'test'});
      throw Error('本应拒绝测试请求');
    }catch(error){
      console.log(JSON.stringify({mode,status:error.status||null,message:error.message}));
    }
  }
})().catch(error=>{console.error(error.message);process.exitCode=1});
