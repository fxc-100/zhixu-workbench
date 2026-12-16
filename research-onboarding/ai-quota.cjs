'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isIP } = require('node:net');

const limits = Object.freeze({ perIpDaily: 10, globalDaily: 60 });
const personalLimit = '今日个人 AI 用量已用完（每天 10 次），请明天再来。';
const globalLimit = '今日全站 AI 用量已用完，请明天再来。';
const shanghaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function clientIp(req) {
  const remote = req.socket.remoteAddress;
  if (!isLoopback(remote)) return remote || 'unknown';
  const header = req.headers['x-real-ip'];
  const address = typeof header === 'string' ? header.trim() : '';
  return isIP(address) ? address : 'unknown';
}

function loadCounts(file, day) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.day === day && saved.counts && typeof saved.counts === 'object' && !Array.isArray(saved.counts)) {
      const entries = Object.entries(saved.counts);
      if (entries.every(([ip, count]) => (ip === 'unknown' || isIP(ip)) && Number.isSafeInteger(count) && count > 0 && count <= limits.perIpDaily) &&
          entries.reduce((sum, [, count]) => sum + count, 0) <= limits.globalDaily) return new Map(entries);
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) console.warn('无法读取 AI 用量记录：', error.message);
  }
  return new Map();
}

function saveCounts(file, day, counts) {
  const tempFile = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempFile, JSON.stringify({ day, counts: Object.fromEntries(counts) }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tempFile, file);
  } catch (error) {
    console.warn('无法保存 AI 用量记录：', error.message);
    try { fs.unlinkSync(tempFile); } catch {}
  }
}

function createQuota({ now = Date.now, file = process.env.AI_QUOTA_FILE || path.join(os.tmpdir(), 'zhixu-ai-quota.json') } = {}) {
  let day = shanghaiDate.format(now());
  const counts = loadCounts(file, day);
  let total = [...counts.values()].reduce((sum, count) => sum + count, 0);

  function consume(ip) {
    const today = shanghaiDate.format(now());
    if (today !== day) {
      day = today;
      counts.clear();
      total = 0;
    }
    const count = counts.get(ip) || 0;
    if (count >= limits.perIpDaily) return personalLimit;
    if (total >= limits.globalDaily) return globalLimit;
    counts.set(ip, count + 1);
    total++;
    saveCounts(file, day, counts);
  }

  return { consume };
}

module.exports = { limits, isLoopback, clientIp, createQuota };
