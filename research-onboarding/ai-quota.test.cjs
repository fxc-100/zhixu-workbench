'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { test } = require('node:test');
const { clientIp, createQuota } = require('./ai-quota.cjs');

const ip = '198.51.100.10';
const personalLimit = '今日个人 AI 用量已用完（每天 10 次），请明天再来。';
const globalLimit = '今日全站 AI 用量已用完，请明天再来。';

function quotaFile(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, '.ai-quota-test-'));
  t.after(() => {
    for (const file of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, file));
    fs.rmdirSync(dir);
  });
  return path.join(dir, 'quota.json');
}

function fill(quota, address, count = 10) {
  for (let i = 0; i < count; i++) assert.equal(quota.consume(address), undefined);
}

test('个人第 11 次被拒', t => {
  const quota = createQuota({ file: quotaFile(t) });
  fill(quota, ip);
  assert.equal(quota.consume(ip), personalLimit);
  assert.equal(quota.consume('198.51.100.11'), undefined);
});

test('全站第 61 次被拒，个人超限优先且不占全站额度', t => {
  const quota = createQuota({ file: quotaFile(t) });
  fill(quota, ip);
  for (let i = 0; i < 5; i++) assert.equal(quota.consume(ip), personalLimit);
  for (let i = 11; i <= 15; i++) fill(quota, `198.51.100.${i}`);
  assert.equal(quota.consume('198.51.100.16'), globalLimit);
  assert.equal(quota.consume(ip), personalLimit);
});

test('上海零点重置个人和全站额度，并替换旧记录', t => {
  const file = quotaFile(t);
  let time = Date.parse('2026-12-06T15:59:59.999Z');
  const quota = createQuota({ file, now: () => time });
  for (let i = 10; i <= 15; i++) fill(quota, `198.51.100.${i}`);
  assert.equal(quota.consume(ip), personalLimit);
  assert.equal(quota.consume('198.51.100.16'), globalLimit);
  time++;
  assert.equal(quota.consume(ip), undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).counts, { [ip]: 1 });
});

test('从 JSON 重载个人和全站用量', t => {
  const file = quotaFile(t);
  const now = () => Date.parse('2026-12-06T00:00:00Z');
  const quota = createQuota({ file, now });
  fill(quota, ip, 9);
  for (let i = 11; i <= 15; i++) fill(quota, `198.51.100.${i}`);
  const reloaded = createQuota({ file, now });
  assert.equal(reloaded.consume(ip), undefined);
  assert.equal(reloaded.consume(ip), personalLimit);
  assert.equal(reloaded.consume('198.51.100.16'), globalLimit);
});

test('回环连接缺少有效 IP 头时共用 unknown 桶，非回环连接忽略该头', t => {
  const quota = createQuota({ file: quotaFile(t) });
  const address = (remoteAddress, headers = {}) => clientIp({ socket: { remoteAddress }, headers });
  fill(quota, address('127.0.0.1'), 4);
  fill(quota, address('::1'), 3);
  fill(quota, address('::ffff:127.0.0.1'), 3);
  assert.equal(quota.consume(address('::1', { 'x-real-ip': 'invalid' })), personalLimit);
  assert.equal(address('127.0.0.1', { 'x-real-ip': ip }), ip);
  assert.equal(address('198.51.100.20', { 'x-real-ip': ip }), '198.51.100.20');
  assert.equal(quota.consume(ip), undefined);
});

test('损坏的 JSON 视为空记录', t => {
  const file = quotaFile(t);
  fs.writeFileSync(file, '{ broken');
  fill(createQuota({ file }), ip);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).counts, { [ip]: 10 });
});

test('写入失败只告警，进程内的额度仍生效', t => {
  const file = path.join(path.dirname(quotaFile(t)), 'missing', 'quota.json');
  const warning = t.mock.method(console, 'warn', () => {});
  const quota = createQuota({ file });
  fill(quota, ip);
  assert.equal(quota.consume(ip), personalLimit);
  assert.equal(warning.mock.callCount(), 10);
});

test('AI 路由在首次付费调用前共用配额', async t => {
  const file = quotaFile(t);
  const env = {
    AI_QUOTA_ENABLED: '1',
    AI_QUOTA_FILE: file,
    DEEPSEEK_API_KEY: 'quota-test-deepseek',
    QIANWEN_API_KEY: 'sk-quota-test-qwen-00000000',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const sourceReview = require('./source-review-v2.cjs');
  t.mock.method(sourceReview, 'parsePdf', async pdf => {
    if (!pdf.toString().startsWith('%PDF-')) throw Error('PDF 文件无效');
    return { text: '第 1 页：用于测试的引文证据。', pages: 1 };
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async () => {
    calls.push(JSON.parse(fs.readFileSync(file, 'utf8')).counts[ip]);
    return { ok: false, status: 502 };
  });
  const aiModule = require.resolve('./ai.cjs');
  delete require.cache[aiModule];
  let { handle } = require(aiModule);
  t.after(() => { delete require.cache[aiModule]; });

  async function request(route, body, address = ip) {
    const method = body === undefined ? 'GET' : 'POST';
    const req = Readable.from(method === 'GET' ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]);
    Object.assign(req, {
      method, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', 'x-real-ip': address },
    });
    const res = new EventEmitter();
    res.writeHead = status => { res.status = status; };
    res.end = data => { res.body = JSON.parse(data); };
    await handle(req, res, `/api/ai/${route}`);
    return { status: res.status, body: res.body };
  }

  const chat = { messages: [{ role: 'user', content: '测试消息' }] };
  const source = { answer: '测试回答', providedText: '引用'.repeat(10001) };
  const audio = { mime: 'audio/ogg', audio: Buffer.from('OggS').toString('base64') };
  const citation = { claim: '测试引文', pdf: Buffer.from('%PDF-fixture').toString('base64') };

  await t.test('JSON 和各付费路由的参数校验失败均不计数', async () => {
    assert.equal((await request('chat', Buffer.from('{ broken'))).status, 400);
    assert.equal((await request('chat', [])).status, 400);
    assert.equal((await request('chat', { messages: [] })).status, 400);
    assert.equal((await request('chat', { ...chat, images: ['invalid'] })).status, 400);
    assert.equal((await request('source-review', { ...source, answer: '' })).status, 400);
    assert.equal((await request('transcribe', { ...audio, audio: 'AAAA' })).status, 400);
    assert.equal((await request('citation-review', { ...citation, claim: '' })).status, 400);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(calls, []);
  });

  await t.test('PDF 无法解析且未调用上游时不计数', async () => {
    assert.equal((await request('source-review', { answer: '测试', providedPdf: 'AAAA' })).body.status, 'unconfirmed');
    assert.equal((await request('citation-review', { ...citation, pdf: 'AAAA' })).body.status, 'unconfirmed');
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(calls, []);
  });

  await t.test('每个请求只计一次，上游失败仍计数，超限返回 429', async () => {
    assert.equal((await request('chat', chat)).status, 502);
    assert.equal((await request('transcribe', audio)).status, 502);
    assert.equal((await request('source-review', source)).status, 200);
    assert.equal((await request('citation-review', citation)).status, 200);
    assert.deepEqual(calls, [1, 2, 3, 3, 4, 4]);

    for (let i = 4; i < 10; i++) assert.equal((await request('chat', chat)).status, 502);
    for (const [route, body] of Object.entries({ chat, transcribe: audio, 'source-review': source, 'citation-review': citation })) {
      assert.deepEqual(await request(route, body), { status: 429, body: { error: personalLimit } });
    }
    assert.equal((await request('transcribe', { ...audio, audio: 'AAAA' })).status, 400);
    assert.equal(calls.length, 12);
  });

  await t.test('全站额度耗尽时返回 429，个人超限文案优先', async () => {
    const concurrentRequests = [];
    for (let i = 11; i <= 15; i++) {
      for (let j = 0; j < 10; j++) concurrentRequests.push(request('chat', chat, `198.51.100.${i}`));
    }
    for (const response of await Promise.all(concurrentRequests)) assert.equal(response.status, 502);
    assert.deepEqual(await request('chat', chat, '198.51.100.16'), { status: 429, body: { error: globalLimit } });
    assert.deepEqual(await request('chat', chat), { status: 429, body: { error: personalLimit } });
    assert.equal(calls.length, 62);
  });

  await t.test('用量耗尽时状态和本地 PDF 提取仍可使用', async () => {
    const before = fs.readFileSync(file, 'utf8');
    const status = await request('status');
    assert.equal(status.status, 200);
    assert.deepEqual(status.body.quota, { perIpDaily: 10, globalDaily: 60 });
    assert.equal(status.body.configured, true);
    assert.ok(status.body.chatLimits && status.body.workflow);
    const extracted = await request('pdf-extract', { pdf: citation.pdf });
    assert.equal(extracted.status, 200);
    assert.equal(extracted.body.text, '第 1 页：用于测试的引文证据。');
    assert.equal(calls.length, 62);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  await t.test('关闭工作台上限后，已用尽的额度不再阻拦模型调用', async () => {
    const before = fs.readFileSync(file, 'utf8');
    const callCount = calls.length;
    process.env.AI_QUOTA_ENABLED = '0';
    delete require.cache[aiModule];
    ({ handle } = require(aiModule));

    assert.equal((await request('status')).body.quota, null);
    for (let i = 0; i < 65; i++) assert.equal((await request('chat', chat)).status, 502);
    assert.equal((await request('transcribe', audio)).status, 502);
    assert.equal((await request('source-review', source)).status, 200);
    assert.equal((await request('citation-review', citation)).status, 200);
    assert.equal(calls.length - callCount, 70);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });
});
