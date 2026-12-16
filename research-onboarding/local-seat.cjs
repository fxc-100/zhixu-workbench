'use strict';
const crypto = require('node:crypto');
const path = require('node:path');

function accountPage(res,status,loggedIn=false){
  const nonce=crypto.randomBytes(16).toString('base64');
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; connect-src 'self'; form-action 'self'; style-src 'nonce-"+nonce+"'"});
  const error=status===429?'尝试次数过多，请稍后再试。':status===401?'令牌无效，请检查后重试。':'';
  res.end(`<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>知序论文工作台</title><style nonce="${nonce}">
    :root{color-scheme:light dark}*{box-sizing:border-box}
    body{display:grid;place-items:center;min-height:95vh;margin:0;font:16px/1.6 system-ui,sans-serif}
    main{width:min(22rem,88vw)}h1{font-size:1.6rem;margin:0 0 1.5rem}
    input,button{font:inherit;padding:.65rem .85rem;border-radius:.55rem;width:100%}
    input{margin:.4rem 0 1rem;border:1px solid #93979e}
    button{background:#275bc4;color:white;border:0;cursor:pointer}
    button:disabled{opacity:.6}small{opacity:.8}p{color:light-dark(#a32b23,#ffaaa2)}
    </style><main><small>本机多人试验版</small><h1>知序论文工作台</h1>
    ${loggedIn?'<form method="post" action="/logout"><button>退出登录</button></form>':
      `<form method="post" action="/session"><label>访问令牌<input name="token" type="password" required autocomplete="off" maxlength="64"></label>
      ${error?'<p role="alert">'+error+'</p>':''}<button>登录</button></form>`}
    </main></html>`);
  return false;
}

// One process, origin and database per account. No request selects a data directory.
function configure(env) {
  const {ZHIXU_SEAT_ID:id, ZHIXU_SEAT_HASH:hash, ZHIXU_TEAM_ROOT:root} = env;
  if ([id,hash,root].every(v=>v===undefined)) return null;
  if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(hash) || !root || !path.isAbsolute(root)) {
    throw Error('试验账号配置不完整，已停止启动。');
  }
  env.ZHIXU_DATA_DIR = path.join(root, id);
  env.WORKBENCH_DISABLE_LOCAL_INTEGRATIONS = '1';
  const host = 'zhixu-' + id + '.localhost';
  let session, expiry = 0, reset = 0, attempts = 0, calls = 0;
  const allowed = /^\/api\/(?:workspace\/backup|library\/(?:state|sync|assets(?:\/[\w.-]+)?|chunks))$/;
  async function allow(req, res, url, readBuffer) {
    const reject = status => {
      if(url.pathname==='/session' && req.headers['sec-fetch-mode']==='navigate')return accountPage(res,status);
      res.writeHead(status, {'Content-Type':'application/json'});
      res.end(JSON.stringify({ok:false, error: status===429?'请求过于频繁':'当前账号无法使用此功能'}));
      return false;
    };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    if (req.headers.host !== host + ':' + req.socket.localPort) return reject(403);
    if (Date.now() >= reset) { reset = Date.now()+60000; attempts = calls = 0; }
    const route = url.pathname;
    const loggedIn = session && Date.now()<expiry &&
      (req.headers.cookie||'').split(/;\s*/).includes('zhixu_session='+session);
    if (route==='/session' && req.method==='POST') {
      if (++attempts>8) return reject(429);
      const token = new URLSearchParams((await readBuffer(req,512)).toString()).get('token') || '';
      const digest = crypto.createHash('sha256').update(token).digest();
      if (!/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(digest,Buffer.from(hash,'hex'))) return reject(401);
      session = crypto.randomBytes(32).toString('hex');
      expiry = Date.now()+8*3600000;
      res.writeHead(303, {Location:'/', 'Set-Cookie':'zhixu_session='+session+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'});
      res.end();
      return false;
    }
    if (req.method==='GET' && (route==='/account' || !loggedIn && route==='/'))return accountPage(res,200,loggedIn);
    if (!loggedIn) return reject(401);
    if (route==='/logout' && req.method==='POST') {
      session = null;
      res.writeHead(req.headers['sec-fetch-mode']==='navigate'?303:204, {Location:'/', 'Set-Cookie':'zhixu_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
      res.end();
      return false;
    }
    if (route.startsWith('/api/')) {
      if (!allowed.test(route)) return reject(403);
      if (++calls>300) return reject(429);
    }
    return true;
  }
  return {host,allow};
}
module.exports = {configure};
