'use strict';
const path = require('node:path');
const fs = require('node:fs');
const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA];
module.exports = process.env.CHROME_PATH || roots.filter(Boolean)
  .map(root => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  .find(file => fs.existsSync(file));
if (!module.exports) throw Error('请用 CHROME_PATH 指定测试用 Chrome 可执行文件。');
