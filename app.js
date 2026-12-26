/* ==========================================================================
   Глубины — вход, бесшовная музыка и послание
   ========================================================================== */

(() => {
  'use strict';

  const RECIPIENT = 'p45max120w5@gmail.com';
  // @ в адресе не кодируем — FormSubmit ждёт именно такой путь.
  const AJAX_ENDPOINT = 'https://formsubmit.co/ajax/' + RECIPIENT;
  const AUDIO_SRC = 'assets/another-him.mp3';

  const TARGET_VOLUME = 0.45;
  const LOOP_XFADE_SECONDS = 0.35;
  const SEND_TIMEOUT_MS = 75000;
  const SLOW_SEND_MS = 11000;
  const SUCCESS_HOLD_MS = 3400;

  const gate = document.getElementById('gate');
  const stage = document.getElementById('stage');
  const abyss = document.getElementById('abyss');
  const form = document.getElementById('messageForm');
  const textarea = document.getElementById('message');
  const honeypot = form ? form.querySelector('input[name="_honey"]') : null;
  const sendButton = document.getElementById('sendButton');
  const status = document.getElementById('status');
  const soundButton = document.getElementById('soundButton');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let entered = false;
  let sendLock = false;
  let successTimer = 0;
  let slowTimer = 0;

  let soundOn = false;
  let audioCtx = null;
  let gainNode = null;
  let sourceNode = null;
  let audioBuffer = null;
  let loopStartSeconds = 0;
  let audioDataPromise = null;
  let musicLoading = null;
  let outputFrame = 0;

  init();

  /* --- Запуск ------------------------------------------------------------- */

  function init() {
    if (!gate || !stage) return;

    stage.inert = true;
    stage.setAttribute('aria-hidden', 'true');
    document.body.classList.add('is-locked');

    reflectSoundState();
    gate.addEventListener('click', enter);
    document.addEventListener('keydown', onFirstKey);

    if (soundButton) soundButton.addEventListener('click', toggleSound);
    if (form) form.addEventListener('submit', onSubmit);
    if (textarea) {
      textarea.addEventListener('input', onTextareaInput);
      textarea.addEventListener('keydown', onTextareaKeydown);
    }
    if (abyss) {
      abyss.addEventListener('playing', () => abyss.classList.add('is-playing'));
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function enter() {
    if (entered) return;
    entered = true;

    gate.disabled = true;
    gate.inert = true;
    gate.classList.add('is-leaving');
    gate.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', onFirstKey);

    document.body.classList.remove('is-locked');
    document.body.classList.add('is-entered');
    stage.inert = false;
    stage.removeAttribute('aria-hidden');

    startBackground();

    soundOn = true;
    reflectSoundState();
    startMusic(audioInDuration());
  }

  function onFirstKey(event) {
    if (event.key !== 'Enter' && event.key !== ' ' && event.code !== 'Space') return;
    event.preventDefault();
    enter();
  }

  function startBackground() {
    if (!abyss || reduceMotion.matches) return;
    abyss.muted = true;
    try {
      const playing = abyss.play();
      if (playing && typeof playing.catch === 'function') playing.catch(() => {});
    } catch (error) {
      // Остаётся статичный постер — сцена всё равно работает.
    }
  }

  function onVisibilityChange() {
    if (!abyss || !entered || reduceMotion.matches) return;
    if (document.hidden) {
      abyss.pause();
      return;
    }
    const playing = abyss.play();
    if (playing && typeof playing.catch === 'function') playing.catch(() => {});
  }

  /* --- Бесшовная музыка --------------------------------------------------- */

  function audioInDuration() {
    return reduceMotion.matches ? 800 : 2600;
  }
  function audioOutDuration() {
    return reduceMotion.matches ? 160 : 500;
  }
  function audioOnDuration() {
    return reduceMotion.matches ? 220 : 900;
  }

  function ensureAudioGraph() {
    if (audioCtx) return true;

    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;

    try {
      audioCtx = new AudioCtor();
      gainNode = audioCtx.createGain();
      gainNode.gain.value = 0;
      gainNode.connect(audioCtx.destination);
      return true;
    } catch (error) {
      audioCtx = null;
      gainNode = null;
      return false;
    }
  }

  function getAudioData() {
    if (audioDataPromise) return audioDataPromise;

    audioDataPromise = fetch(AUDIO_SRC).then((response) => {
      if (!response.ok) throw new Error('Audio HTTP ' + response.status);
      return response.arrayBuffer();
    }).catch((error) => {
      audioDataPromise = null;
      throw error;
    });

    return audioDataPromise;
  }

  function decodeAudioBuffer(data) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (buffer) => {
        if (settled) return;
        settled = true;
        resolve(buffer);
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };

      try {
        const result = audioCtx.decodeAudioData(data, finish, fail);
        if (result && typeof result.then === 'function') {
          result.then(finish, fail);
        }
      } catch (error) {
        fail(error);
      }
    });
  }

  /*
   * В начале трека есть короткий подъём громкости. Если просто повторять
   * буфер, на каждом стыке слышен провал. Кроссфейдим хвост с началом и
   * начинаем следующий круг с позиции loopStart.
   */
  function prepareLoopBuffer(buffer) {
    const fadeFrames = Math.min(
      Math.round(LOOP_XFADE_SECONDS * buffer.sampleRate),
      Math.floor(buffer.length / 4)
    );
    if (fadeFrames <= 1) return 0;

    const head = new Float32Array(fadeFrames);

    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      head.set(data.subarray(0, fadeFrames));

      for (let i = 0; i < fadeFrames; i++) {
        const phase = (i / (fadeFrames - 1)) * Math.PI * 0.5;
        const tailIndex = buffer.length - fadeFrames + i;
        data[tailIndex] = data[tailIndex] * Math.cos(phase) + head[i] * Math.sin(phase);
      }
    }

    return fadeFrames / buffer.sampleRate;
  }

  async function loadMusic() {
    if (!audioBuffer) {
      try {
        const data = await getAudioData();
        const decoded = await decodeAudioBuffer(data);
        loopStartSeconds = prepareLoopBuffer(decoded);
        audioBuffer = decoded;
      } catch (error) {
        // decodeAudioData может забрать ArrayBuffer себе — при повторе
        // загружаем файл заново.
        audioDataPromise = null;
        throw error;
      }
    }

    if (!audioCtx || !gainNode || sourceNode) return;

    sourceNode = audioCtx.createBufferSource();
    sourceNode.buffer = audioBuffer;
    sourceNode.loop = true;
    sourceNode.loopStart = loopStartSeconds;
    sourceNode.loopEnd = audioBuffer.duration;
    sourceNode.connect(gainNode);

    setGain(0);
    sourceNode.start(0);
  }

  function startMusic(fadeMs) {
    if (!ensureAudioGraph()) {
      handleAudioFailure(new Error('Web Audio is not supported'));
      return;
    }

    if (audioCtx.state === 'suspended') {
      const resumed = audioCtx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }

    if (sourceNode) {
      if (soundOn) fadeOutputTo(TARGET_VOLUME, fadeMs);
      else setGain(0);
      return;
    }

    if (musicLoading) return;

    musicLoading = loadMusic().then(() => {
      if (soundOn) fadeOutputTo(TARGET_VOLUME, fadeMs);
    }).catch(handleAudioFailure).finally(() => {
      musicLoading = null;
    });
  }

  function toggleSound() {
    if (!entered) return;

    if (soundOn) {
      soundOn = false;
      reflectSoundState();
      // Источник продолжает идти без звука — позиция и стык не теряются.
      fadeOutputTo(0, audioOutDuration());
      return;
    }

    if (!ensureAudioGraph()) {
      handleAudioFailure(new Error('Web Audio is not supported'));
      return;
    }

    if (audioCtx.state === 'suspended') {
      const resumed = audioCtx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }

    soundOn = true;
    reflectSoundState();
    startMusic(audioOnDuration());
  }

  function handleAudioFailure(error) {
    console.warn('[Глубины] Музыка не запустилась:', error);
    soundOn = false;
    reflectSoundState();
  }

  function reflectSoundState() {
    if (!soundButton) return;
    soundButton.classList.toggle('is-muted', !soundOn);
    soundButton.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
    soundButton.setAttribute('aria-label', soundOn ? 'Выключить музыку' : 'Включить музыку');
  }

  function setGain(value) {
    if (gainNode) gainNode.gain.value = Math.max(0, Math.min(1, value));
  }

  function cancelOutputFade() {
    if (outputFrame) {
      window.cancelAnimationFrame(outputFrame);
      outputFrame = 0;
    }
  }

  function fadeOutputTo(target, duration, done) {
    cancelOutputFade();

    if (!gainNode) {
      if (done) done();
      return;
    }

    const clamped = Math.max(0, Math.min(1, target));
    if (duration <= 0) {
      setGain(clamped);
      if (done) done();
      return;
    }

    const from = gainNode.gain.value;
    const started = performance.now();

    function tick(now) {
      const progress = Math.min(1, (now - started) / duration);
      const eased = progress * progress * (3 - 2 * progress);
      setGain(from + (clamped - from) * eased);

      if (progress < 1) {
        outputFrame = window.requestAnimationFrame(tick);
      } else {
        outputFrame = 0;
        if (done) done();
      }
    }

    outputFrame = window.requestAnimationFrame(tick);
  }

  /* --- Послание ----------------------------------------------------------- */

  async function onSubmit(event) {
    event.preventDefault();
    if (sendLock) return;

    // Боту — тихая видимость успеха, человеку — настоящая отправка.
    if (honeypot && honeypot.value) {
      clearSuccessState();
      finishSendSuccess(textarea ? textarea.value.trim() : '');
      return;
    }

    const message = textarea ? textarea.value.trim() : '';
    if (!message) {
      clearSuccessState();
      setStatus('error', 'Введите послание.');
      if (textarea) textarea.focus({ preventScroll: true });
      return;
    }

    sendLock = true;
    beginSend();

    try {
      await sendMessage(message);
      finishSendSuccess(message);
    } catch (error) {
      finishSendFailure(message, error);
    } finally {
      sendLock = false;
    }
  }

  function sendMessage(message) {
    const data = new URLSearchParams();
    data.set('message', message);
    data.set('_subject', 'Послание из Глубин');
    data.set('_template', 'table');
    data.set('_captcha', 'false');
    data.set('_honey', '');

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

    return fetch(AJAX_ENDPOINT, {
      method: 'POST',
      body: data.toString(),
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
      },
      signal: controller.signal,
      keepalive: true
    }).then(async (response) => {
      const text = await response.text();
      let payload = null;
      if (text) {
        try { payload = JSON.parse(text); } catch (error) { payload = null; }
      }

      if (!response.ok) throw new Error('FormSubmit HTTP ' + response.status);
      if (!payload) throw new Error('FormSubmit вернул неожиданный ответ');

      const accepted = payload.success === true ||
                       payload.success === 'true' ||
                       payload.success === 'success';

      if (!accepted) {
        const rejection = new Error(payload.message || 'FormSubmit отклонил послание');
        if (/activation|activate|актив/i.test(rejection.message)) {
          rejection.code = 'activation';
        }
        throw rejection;
      }

      return payload;
    }).finally(() => {
      window.clearTimeout(timeoutId);
    });
  }

  function setSendLabel(label) {
    if (sendButton) sendButton.setAttribute('aria-label', label);
  }

  function beginSend() {
    sendLock = true;
    clearTimeout(successTimer);
    successTimer = 0;
    clearTimeout(slowTimer);
    slowTimer = 0;

    form.classList.remove('is-sent');
    sendButton.classList.remove('is-sent');
    sendButton.disabled = true;
    sendButton.setAttribute('aria-busy', 'true');
    setSendLabel('Отправляется');

    setStatus('sending', 'Отправка…');

    slowTimer = window.setTimeout(() => {
      if (!sendLock) return;
      if (status && status.dataset.state === 'sending') {
        setStatus('sending', 'Ещё немного…');
      }
    }, SLOW_SEND_MS);
  }

  function finishSendSuccess(message) {
    sendLock = false;
    clearTimeout(slowTimer);
    slowTimer = 0;

    sendButton.disabled = false;
    sendButton.removeAttribute('aria-busy');
    sendButton.classList.add('is-sent');
    form.classList.add('is-sent');
    setSendLabel('Отправить послание');

    setStatus('success', 'Отправлено.');

    if (textarea && textarea.value.trim() === message) {
      textarea.value = '';
    }

    clearTimeout(successTimer);
    successTimer = window.setTimeout(() => {
      sendButton.classList.remove('is-sent');
      form.classList.remove('is-sent');
    }, SUCCESS_HOLD_MS);
  }

  function finishSendFailure(message, error) {
    sendLock = false;
    clearTimeout(slowTimer);
    slowTimer = 0;

    sendButton.disabled = false;
    sendButton.removeAttribute('aria-busy');
    sendButton.classList.remove('is-sent');
    form.classList.remove('is-sent');
    setSendLabel('Отправить послание');

    const mailto = 'mailto:' + RECIPIENT +
      '?subject=' + encodeURIComponent('Послание из Глубин') +
      '&body=' + encodeURIComponent(message);

    if (error && error.code === 'activation') {
      setStatusWithLink('error', 'Форма не подтверждена. Проверьте почту.', 'Написать письмом', mailto);
    } else if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      setStatusWithLink('error', 'Нет ответа.', 'Написать письмом', mailto);
    } else {
      setStatusWithLink('error', 'Не отправлено.', 'Написать письмом', mailto);
    }

    console.warn('[Глубины] Послание не отправлено:', error);
  }

  function clearSuccessState() {
    clearTimeout(successTimer);
    successTimer = 0;
    if (form) form.classList.remove('is-sent');
    if (sendButton) sendButton.classList.remove('is-sent');
  }

  function clearStatus() {
    if (!status) return;
    status.replaceChildren();
    status.removeAttribute('data-state');
  }

  function setStatus(state, text) {
    if (!status) return;
    clearStatus();
    status.dataset.state = state;
    status.textContent = text;
  }

  function setStatusWithLink(state, text, linkText, href) {
    if (!status) return;
    clearStatus();
    status.dataset.state = state;
    status.append(document.createTextNode(text + ' '));

    const link = document.createElement('a');
    link.href = href;
    link.textContent = linkText;
    status.append(link);
  }

  function onTextareaInput() {
    if (sendLock) return;

    if (status && (status.dataset.state === 'success' || status.dataset.state === 'error')) {
      clearStatus();
    }

    if (form && form.classList.contains('is-sent')) {
      clearSuccessState();
    }
  }

  function onTextareaKeydown(event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    }
  }
})();
