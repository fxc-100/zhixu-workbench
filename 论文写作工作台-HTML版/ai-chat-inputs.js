(() => {
  'use strict';

  const maxFileBytes = 5 * 1024 * 1024;
  const maxImageBytes = 2 * 1024 * 1024;
  const maxAudioBytes = 4 * 1024 * 1024;
  // Leave room for the recorder's final chunk and DashScope's five-minute limit.
  const maxRecordingMs = 285000;
  const recordingMessage = '录音中，再点麦克风结束并转写。单次最长 4 分 45 秒。';
  const excerptLength = 1800;
  const imageMimes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

  function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(Error('无法读取文件。'));
      reader.readAsDataURL(blob);
    });
  }

  async function readImage(file, mime) {
    const bitmap = await createImageBitmap(file);
    const tooLarge = bitmap.width * bitmap.height > 16000000;
    bitmap.close();
    if (tooLarge) throw Error('图片像素过多，请缩小后再添加。');
    return { mime, data: await base64(file) };
  }

  async function readAttachment(file, extension, signal) {
    if (extension === 'pdf') {
      const pdf = await base64(file);
      const response = await fetch('/api/ai/pdf-extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pdf }), signal,
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '未能提取 PDF 文字。');
      return { text: String(data.text || ''), truncated: Boolean(data.truncated) || Number(data.missingTextPages) > 0 };
    }
    if (extension === 'docx') {
      const { html } = await window.ZHIXU_IMPORT.readDocx(file);
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      return { text: Array.from(parsed.body.children, node => node.textContent).join('\n') };
    }
    const bytes = await file.arrayBuffer();
    const bom = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
    const encoding = bom[0] === 0xff && bom[1] === 0xfe ? 'utf-16le' : bom[0] === 0xfe && bom[1] === 0xff ? 'utf-16be' : 'utf-8';
    return { text: new TextDecoder(encoding).decode(bytes) };
  }

  window.initWorkbenchChatInputs = function ({ panel, appendTranscript, onChange }) {
    const find = id => panel.querySelector('#' + id);
    const fileInput = find('ai-attachment-input'), fileButton = find('ai-add-attachment');
    const imageInput = find('ai-image-input'), imageButton = find('ai-add-image');
    const add = find('ai-composer-add'), menu = find('ai-add-options');
    const list = find('ai-attachment-list'), status = find('ai-input-status');
    const mic = find('ai-dictation');
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'button small';
    discard.textContent = '丢弃录音';
    discard.hidden = true;
    status.after(discard);
    const attachments = new Set();
    let voice;

    function setMenu(open, focus = false) {
      menu.hidden = !open;
      add.setAttribute('aria-expanded', String(open));
      if (focus) (open ? fileButton : add).focus({ preventScroll: true });
    }
    add.onclick = () => setMenu(menu.hidden, true);
    add.parentElement.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        event.stopPropagation();
        setMenu(false, true);
      }
    });
    document.addEventListener('pointerdown', event => {
      if (!menu.hidden && !add.parentElement.contains(event.target)) setMenu(false);
    });
    fileButton.onclick = () => { setMenu(false, true); fileInput.click(); };
    imageButton.onclick = () => { setMenu(false, true); imageInput.click(); };

    function renderFiles() {
      list.replaceChildren();
      for (const attachment of attachments) {
        const item = document.createElement('li'), label = document.createElement('span'), remove = document.createElement('button');
        const name = attachment.name;
        label.textContent = name + (attachment.pending ? ' · 读取中' : attachment.truncated ? ' · 发送摘录' : '');
        label.title = label.textContent;
        remove.type = 'button';
        remove.className = 'text-button';
        remove.textContent = '×';
        remove.setAttribute('aria-label', '移除附件 ' + name);
        remove.onclick = () => {
          attachment.controller.abort();
          attachments.delete(attachment);
          renderFiles();
        };
        if (attachment.image) {
          const preview = document.createElement('img');
          preview.alt = '';
          preview.src = 'data:' + attachment.image.mime + ';base64,' + attachment.image.data;
          item.append(preview);
        }
        item.append(label, remove);
        list.append(item);
      }
      list.hidden = !attachments.size;
      onChange();
    }

    function addFiles(input, images) {
      const files = [...input.files];
      input.value = '';
      status.textContent = '';
      const errors = [];
      for (const file of files) {
        const extension = file.name.split('.').at(-1).toLowerCase();
        const mime = images && Object.hasOwn(imageMimes, extension) ? imageMimes[extension] : '';
        const valid = images ? mime && file.size <= maxImageBytes
          : ['pdf', 'docx', 'txt', 'md', 'markdown'].includes(extension) && file.size <= maxFileBytes;
        if (!valid || !file.size) {
          errors.push(file.name + (images ? '：请选择不超过 2 MB 的 PNG、JPEG 或 WebP 图片。'
            : '：请选择不超过 5 MB 的 PDF、DOCX、TXT 或 Markdown 文件。'));
          continue;
        }
        if (attachments.size >= 3) { errors.push('每次最多添加 3 个附件。'); break; }
        if (images && [...attachments].filter(item => item.isImage).length >= 2) { errors.push('一轮最多添加 2 张图片。'); break; }
        const attachment = { name: file.name, pending: true, isImage: images, controller: new AbortController() };
        attachments.add(attachment);
        const read = images ? readImage(file, mime) : readAttachment(file, extension, attachment.controller.signal);
        void read.then(result => {
          if (!attachments.has(attachment)) return;
          if (images) attachment.image = result;
          else {
            const text = result.text.trim();
            if (!text) throw Error('没有提取到文字。');
            attachment.text = text.slice(0, excerptLength);
            attachment.truncated = result.truncated || text.length > excerptLength;
          }
          attachment.pending = false;
          renderFiles();
        }).catch(error => {
          if (!attachments.delete(attachment)) return;
          status.textContent = file.name + '：' + (error.message || '无法读取。');
          renderFiles();
        });
      }
      if (errors.length) status.textContent = errors.join('\n');
      renderFiles();
    }
    fileInput.onchange = () => addFiles(fileInput, false);
    imageInput.onchange = () => addFiles(imageInput, true);

    function release(run) {
      clearTimeout(run.timer);
      const stream = run.stream;
      run.stream = undefined;
      stream?.getTracks().forEach(track => track.stop());
    }

    function setMic(label, { disabled = false, recording = false, title = label } = {}) {
      mic.disabled = disabled;
      mic.setAttribute('aria-label', label);
      mic.title = title;
      mic.setAttribute('aria-pressed', String(recording));
    }

    function finishVoice(run) {
      release(run);
      if (voice !== run) return;
      voice = undefined;
      discard.hidden = true;
      setMic('语音输入', { title: '录音结束后交给千问转写' });
    }

    function cancelVoice() {
      if (!voice) return;
      const run = voice;
      run.controller.abort();
      if (run.recorder?.state === 'recording') run.recorder.stop();
      finishVoice(run);
    }

    discard.onclick = () => {
      cancelVoice();
      status.textContent = '录音已丢弃。';
      mic.focus({ preventScroll: true });
    };

    function stopRecording(run, notice = '') {
      run.notice = notice;
      setMic('正在结束录音', { disabled: true });
      run.recorder.stop();
    }

    function keepRecordingForRetry(message) {
      setMic('转写已录音频');
      discard.hidden = false;
      status.textContent = message + ' 录音已保留，点麦克风即可转写。';
    }

    async function transcribeVoice(run) {
      setMic('正在转写', { disabled: true });
      discard.hidden = true;
      status.textContent = run.notice + '正在由千问转写…';
      const deadline = AbortSignal.timeout(110000);
      const signal = AbortSignal.any([run.controller.signal, deadline]);
      try {
        const audio = await base64(run.blob);
        const response = await fetch('/api/ai/transcribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio, mime: run.blob.type }), signal,
        });
        const data = await response.json();
        if (!response.ok || typeof data.text !== 'string' || !data.text.trim()) {
          throw Error(data.error || '没有识别到可用文字。');
        }
        if (voice !== run) return;
        appendTranscript(data.text.trim());
        status.textContent = run.notice + (data.truncated
          ? '千问返回的文字达到长度上限，已填入可用部分。'
          : '转写已填入输入框，可以修改后发送。');
        finishVoice(run);
      } catch (error) {
        if (voice !== run) return;
        const message = deadline.aborted ? '语音转写超时。'
          : error instanceof TypeError ? '无法连接语音转写服务。'
            : error instanceof SyntaxError ? '语音转写服务返回了无效响应。'
              : error.message || '转写失败。';
        keepRecordingForRetry(run.notice + message);
      }
    }

    mic.onclick = async () => {
      if (voice?.recorder?.state === 'recording') { stopRecording(voice); return; }
      if (voice?.blob && !mic.disabled) { await transcribeVoice(voice); return; }
      if (voice) return;
      const mime = ['audio/webm', 'audio/ogg'].find(type => window.MediaRecorder?.isTypeSupported(type));
      if (!mime || !navigator.mediaDevices?.getUserMedia) {
        status.textContent = '当前浏览器无法录音，请使用支持麦克风的 HTTPS 或本机工作台页面。';
        return;
      }
      const run = { controller: new AbortController() };
      voice = run;
      setMic('正在连接麦克风', { disabled: true });
      status.textContent = '正在等待麦克风权限…';
      try {
        run.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 } } });
        if (voice !== run) { release(run); return; }
        const recorder = new MediaRecorder(run.stream, { mimeType: mime, audioBitsPerSecond: 64000 });
        run.recorder = recorder;
        const chunks = [];
        let size = 0;
        recorder.ondataavailable = event => {
          if (voice !== run || !event.data.size) return;
          chunks.push(event.data);
          size += event.data.size;
          if (size >= maxAudioBytes - 256 * 1024 && recorder.state === 'recording') {
            stopRecording(run, '录音已接近 4 MB 的大小上限。');
          }
        };
        recorder.onerror = () => {
          // MediaRecorder emits the last audio chunk and stop after an error.
          run.notice = '录音意外中断。';
        };
        const track = run.stream.getAudioTracks()[0];
        const showCaptureStatus = () => {
          if (voice === run && recorder.state === 'recording') {
            status.textContent = track.muted
              ? '麦克风暂时没有信号，录音仍在进行。'
              : recordingMessage;
          }
        };
        track.addEventListener('mute', showCaptureStatus);
        track.addEventListener('unmute', showCaptureStatus);
        recorder.onstop = () => {
          release(run);
          if (voice !== run) return;
          run.notice ??= '麦克风连接中断。';
          if (!size || size > maxAudioBytes) {
            status.textContent = run.notice + (size ? '录音超过 4 MB，请缩短录音。' : '没有可用录音，请检查麦克风。');
            finishVoice(run);
            return;
          }
          run.blob = new Blob(chunks, { type: mime });
          chunks.length = 0;
          if (run.deferred) keepRecordingForRetry(run.notice);
          else void transcribeVoice(run);
        };
        recorder.start(1000);
        setMic('结束录音', { recording: true });
        showCaptureStatus();
        run.timer = setTimeout(() => {
          if (recorder.state === 'recording') stopRecording(run, '已达到单次录音时长上限。');
        }, maxRecordingMs);
      } catch {
        if (voice === run) status.textContent = '无法使用麦克风，请检查浏览器权限后重试。';
        finishVoice(run);
      }
    };

    const visibility = new MutationObserver(() => {
      if (panel.hidden || panel.closest('[inert]')) {
        setMenu(false);
        if (voice?.recorder?.state === 'recording') {
          voice.deferred = true;
          stopRecording(voice, '收起面板时已结束录音。');
        } else if (voice && !voice.recorder) {
          cancelVoice();
          status.textContent = '';
        }
      }
    });
    visibility.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    visibility.observe(panel.closest('aside'), { attributes: true, attributeFilter: ['inert'] });
    window.addEventListener('pagehide', cancelVoice);

    return {
      get pending() { return [...attachments].some(item => item.pending); },
      snapshot: () => [...attachments].filter(item => !item.pending),
      consume(sent) { for (const attachment of sent) attachments.delete(attachment); renderFiles(); },
      reset() {
        setMenu(false);
        cancelVoice();
        for (const attachment of attachments) attachment.controller.abort();
        attachments.clear();
        status.textContent = '';
        renderFiles();
      },
    };
  };
})();
