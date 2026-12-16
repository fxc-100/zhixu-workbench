(function () {
  'use strict';

  const base = '/api/integrations/';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const state = {};

  function connection(provider) {
    if (!Object.hasOwn(state, provider)) {
      try { state[provider] = JSON.parse(sessionStorage.getItem('zhixu.integration.' + provider)); }
      catch (_) { state[provider] = null; }
    }
    return state[provider];
  }

  function store(provider, value) {
    state[provider] = value;
    try {
      const name = 'zhixu.integration.' + provider;
      if (value) sessionStorage.setItem(name, JSON.stringify(value));
      else sessionStorage.removeItem(name);
    } catch (_) { /* Keep the connection in memory if storage is unavailable. */ }
  }

  async function request(path, body) {
    if (location.protocol === 'file:') throw new Error('请通过工作台服务打开页面后连接。');
    if (body && path.startsWith('cloud/') && !local && !window.isSecureContext) {
      throw new Error('请通过 HTTPS 打开工作台后连接。');
    }
    let response, data;
    try {
      response = await fetch(base + path, {
        cache: 'no-store', signal: AbortSignal.timeout(35000),
        ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      data = await response.json();
    } catch (_) {
      throw new Error('工作台连接服务不可用，请稍后重试。');
    }
    if (!response.ok || !data.ok) throw new Error(data.error?.message || '连接未完成，请稍后重试。');
    return data;
  }

  function keyForm(provider) {
    const zotero = provider === 'zotero';
    const link = zotero ? 'https://www.zotero.org/settings/keys' : 'https://www.deepl.com/your-account/keys';
    const label = zotero ? 'Zotero' : 'DeepL';
    return `<form method="post" class="connection-guide" id="integration-${provider}-form">
      <p>${zotero ? '先将文献同步到 Zotero 网页库，再创建可读取个人文献库的 API 密钥。' : '使用 DeepL API Free 或 Pro 的密钥。提交翻译时，原文会发送给 DeepL，并可能消耗账户额度。'}</p>
      <p><a href="${link}" target="_blank" rel="noopener noreferrer">前往 ${label} 管理 API 密钥</a></p>
      <label for="integration-${provider}-key">${label} API 密钥</label>
      <input type="password" id="integration-${provider}-key" name="key" maxlength="256" required autocomplete="off" spellcheck="false" placeholder="粘贴 API 密钥">
      <div class="connection-actions">
        <button type="submit" class="button small primary">验证并连接</button>
        <button type="button" class="button small" id="integration-${provider}-disconnect" hidden>断开连接</button>
      </div>
      <p class="settings-hint">密钥保存在当前标签页会话，刷新可继续使用。断开连接可清除密钥。</p>
    </form>`;
  }

  function bindKeyForm(provider, onConnect, onDisconnect, showError) {
    const form = document.getElementById(`integration-${provider}-form`);
    const button = form.querySelector('[type="submit"]');
    const disconnect = document.getElementById(`integration-${provider}-disconnect`);
    disconnect.hidden = !connection(provider);
    form.onsubmit = async event => {
      event.preventDefault();
      const input = form.elements.key;
      const key = input.value.trim();
      if (!key) { showError('请输入 API 密钥。'); return; }
      button.disabled = disconnect.disabled = input.disabled = true;
      showError('正在验证密钥…', 'checking');
      try {
        const result = await request(`cloud/${provider}/check`, { key });
        if (!form.isConnected || !form.closest('dialog')?.open) return;
        store(provider, { ...result, key });
        input.value = '';
        disconnect.hidden = false;
        onConnect(result);
      } catch (error) {
        if (form.isConnected) showError(error.message);
      } finally {
        button.disabled = disconnect.disabled = input.disabled = false;
      }
    };
    disconnect.onclick = () => {
      store(provider, null);
      form.reset();
      disconnect.hidden = true;
      onDisconnect();
    };
  }

  function zoteroItems(mode, q, start) {
    if (mode === 'local') return request('zotero?' + new URLSearchParams({ q, start }));
    const account = connection('zotero');
    if (!account) throw new Error('请先输入 Zotero API 密钥并连接。');
    return request('cloud/zotero/items', { key: account.key, userId: account.userId, q, start });
  }

  function openZotero(dialog, escape, importRecords) {
    dialog(`<h2>连接 Zotero</h2>
      <p class="muted">从个人文献库选取题录加入图书馆。附件和笔记请另行导入。</p>
      ${local ? '<label for="zotero-source">文献库来源</label><select id="zotero-source"><option value="cloud">Zotero 网页库</option><option value="local">本机 Zotero</option></select>' : ''}
      <div id="zotero-online">${keyForm('zotero')}</div>
      <p id="zotero-local-help" class="muted" hidden>启动 Zotero 桌面版，并在「设置 → 高级」中允许本机应用通信。</p>
      <p id="zotero-account" role="status"></p>
      <div class="zotero-search" id="zotero-search">
        <label for="zotero-query">搜索 Zotero 文献</label>
        <input type="search" id="zotero-query" maxlength="200" placeholder="题名、作者或关键词">
        <button type="button" class="button" id="zotero-search-btn">搜索</button>
      </div>
      <p id="zotero-status" role="status"></p>
      <div id="zotero-results" class="zotero-results"></div>
      <div class="dialog-actions">
        <button type="button" class="button" data-close>关闭</button>
        <button type="button" class="button" id="zotero-more" hidden>加载更多</button>
        <button type="button" class="button primary" id="zotero-import" disabled>加入图书馆</button>
      </div>`);

    const get = id => document.getElementById(id);
    const source = get('zotero-source'), search = get('zotero-search'), input = get('zotero-query');
    const accountStatus = get('zotero-account'), status = get('zotero-status'), list = get('zotero-results');
    const more = get('zotero-more'), add = get('zotero-import'), searchButton = get('zotero-search-btn');
    let records = [], query = '', start = 0, generation = 0;
    let mode = 'cloud';

    async function load(append = false) {
      const current = ++generation;
      const offset = append ? start + 30 : 0;
      if (!append) {
        query = input.value.trim();
        records = [];
        list.replaceChildren();
        more.hidden = true;
      }
      more.disabled = add.disabled = searchButton.disabled = true;
      status.textContent = '正在读取 Zotero 文献…';
      try {
        const data = await zoteroItems(mode, query, offset);
        if (current !== generation || !list.isConnected) return;
        const first = records.length;
        records.push(...data.records);
        start = data.start;
        list.insertAdjacentHTML('beforeend', data.records.map((record, i) =>
          `<label class="zotero-row"><input type="checkbox" data-zotero-index="${first + i}"><span><strong>${escape(record.title)}</strong><small>${escape(record.author || '作者待补充')} · ${escape(record.year || '年份待补充')} · ${escape(record.source || '来源待补充')}</small></span></label>`).join(''));
        status.textContent = records.length ? `已显示 ${records.length} / ${data.total} 条。勾选要加入的文献。`
          : query ? '没有匹配的文献。' : '暂无题录。使用网页库时，请确认文献已同步到 Zotero。';
        more.hidden = start + 30 >= data.total;
      } catch (error) {
        if (current === generation) status.textContent = '读取 Zotero 失败：' + error.message;
      } finally {
        if (current === generation) {
          more.disabled = searchButton.disabled = false;
          add.disabled = !records.length;
        }
      }
    }

    function refresh() {
      generation++;
      const account = mode === 'cloud' ? connection('zotero') : null;
      const ready = mode === 'local' || Boolean(account);
      get('zotero-online').hidden = mode === 'local';
      get('zotero-local-help').hidden = mode !== 'local';
      search.hidden = !ready;
      accountStatus.textContent = account ? `已连接 Zotero${account.username ? ' · ' + account.username : ''}` : '';
      if (ready) load();
      else {
        records = [];
        list.replaceChildren();
        more.hidden = add.disabled = true;
        status.textContent = '请连接你的 Zotero API 密钥。';
      }
    }

    bindKeyForm('zotero', refresh, refresh, message => { accountStatus.textContent = message; });
    if (source) source.onchange = () => { mode = source.value; input.value = ''; refresh(); };
    searchButton.onclick = () => load();
    input.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); load(); }
    };
    more.onclick = () => load(true);
    add.onclick = () => {
      const selected = [...list.querySelectorAll('[data-zotero-index]:checked')];
      const result = importRecords(selected.map(el => records[Number(el.dataset.zoteroIndex)]));
      status.textContent = result.message;
      if (result.done) selected.forEach(el => { el.checked = false; });
    };
    refresh();
  }

  function deepLCard() {
    return `<section class="connection-card"><div class="connection-heading"><div><h3>DeepL 阅读翻译</h3><p>连接后可在 PDF 阅读器翻译选文。</p></div></div>
      ${keyForm('deepl')}
      <p id="settings-translation-status" class="connection-status" role="status"></p>
      <div class="connection-actions"><button type="button" class="button small" id="settings-check-translation" hidden>重新检查</button></div>
    </section>`;
  }

  async function localDeepLConfigured() {
    if (!local) return false;
    try { return (await request('translate/status')).configured === true; }
    catch (_) { return false; }
  }

  function bindDeepLCard() {
    const status = document.getElementById('settings-translation-status');
    const check = document.getElementById('settings-check-translation');
    const paint = (message, state = 'unavailable') => {
      status.textContent = message;
      status.dataset.state = state;
    };
    const connected = result => paint(result.quotaExhausted
      ? `DeepL API ${result.plan} 已连接，账户额度已用尽。`
      : `DeepL API ${result.plan} 已连接。`, 'connected');
    let version = 0;
    async function refresh() {
      const current = ++version;
      const account = connection('deepl');
      if (account) {
        check.hidden = false;
        connected(account);
        return;
      }
      paint('请连接你的 DeepL API 密钥。');
      check.hidden = true;
      if (await localDeepLConfigured() && current === version) {
        check.hidden = false;
        paint('已配置本机密钥，点击重新检查以验证。', 'configured');
      }
    }
    bindKeyForm('deepl', () => { refresh(); updateReader(); }, () => { refresh(); updateReader(); },
      (message, state) => { version++; paint(message, state); });
    check.onclick = async () => {
      const current = ++version;
      const account = connection('deepl');
      check.disabled = true;
      paint('正在检查 DeepL…', 'checking');
      try {
        const result = account ? await request('cloud/deepl/check', { key: account.key }) : await request('translate/status', {});
        if (current !== version) return;
        if (account) store('deepl', { ...result, key: account.key });
        connected(result);
      } catch (error) {
        if (current === version) paint(error.message);
      } finally { check.disabled = false; }
    };
    refresh();
  }

  let readerBusy = false, readerCheck = 0;
  async function updateReader() {
    const current = ++readerCheck;
    const button = document.getElementById('translation-submit');
    const status = document.getElementById('translation-status');
    const available = Boolean(connection('deepl')) || await localDeepLConfigured();
    if (current !== readerCheck || readerBusy) return;
    button.disabled = !available;
    status.textContent = available ? '' : '连接 DeepL 后即可翻译。';
  }

  function bindReader(dialog) {
    const get = id => document.getElementById(id);
    const button = get('translation-submit');
    const status = get('translation-status');
    get('translation-configure').onclick = () => {
      dialog(`<h2>配置翻译</h2>${deepLCard()}<div class="dialog-actions"><button type="button" class="button" data-close>返回阅读</button></div>`);
      bindDeepLCard();
    };
    button.disabled = true;
    button.onclick = async () => {
      const text = get('translation-input').value.trim();
      if (!text) { status.textContent = '请先粘贴原文。'; return; }
      const account = connection('deepl');
      const body = { text, target: get('translation-target').value };
      readerBusy = button.disabled = true;
      status.textContent = '正在翻译…';
      get('translation-output').value = '';
      try {
        const result = account ? await request('cloud/deepl/translate', { ...body, key: account.key }) : await request('translate', body);
        if (connection('deepl') !== account) { status.textContent = '连接已更改，请重新翻译。'; return; }
        get('translation-output').value = result.text;
        status.textContent = '翻译完成，请对照原文核对。';
      } catch (error) {
        status.textContent = '翻译未完成：' + error.message;
      } finally {
        readerBusy = false;
        button.disabled = !connection('deepl') && !await localDeepLConfigured();
      }
    };
    updateReader();
  }

  window.workbenchIntegrations = { openZotero, deepLCard, bindDeepLCard, bindReader };
})();
