'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {resolveDataDir} = require('./library-store.cjs');

// Same portable format as the backup dialog. Only rotate files owned by this feature.
const pattern = /^workspace-\d{13}-[a-f0-9]{64}\.json$/;
async function storeBackup(bytes) {
  const b = JSON.parse(bytes.toString('utf8'));
  const digest = crypto.createHash('sha256')
    .update(JSON.stringify({state:b.state, files:b.files, extra:b.extra ?? null})).digest('hex');
  if (b.format !== 'zhixu-workspace-backup' || b.version !== 1 || b.checksum !== digest ||
      !Array.isArray(b.files) || !Array.isArray(b.state?.projects) ||
      b.state.projects.some(p => typeof p?.html !== 'string')) {
    throw Object.assign(Error('工作区副本未通过完整性检查。'), {status:400});
  }
  const dir = path.join(resolveDataDir(), 'workspace-backups');
  await fs.mkdir(dir, {recursive:true,mode:0o700});
  const file = 'workspace-' + Date.now() + '-' + digest + '.json';
  const stage = path.join(dir, crypto.randomUUID()+'.tmp');
  try {
    await fs.writeFile(stage, bytes, {flag:'wx', mode:0o600, flush:true});
    await fs.rename(stage, path.join(dir,file));
  } finally {
    await fs.rm(stage, {force:true});
  }
  const history = (await fs.readdir(dir)).filter(name=>pattern.test(name)).sort().reverse();
  for (const old of history.slice(5)) await fs.rm(path.join(dir,old), {force:true});
  return {file,checksum:digest};
}
module.exports = {storeBackup};
