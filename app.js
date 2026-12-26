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

    setupTitleEchoes();
    setupTrail();
  }

  /* --- Эхо заголовка и градиентный след за курсором ----------------------- */

  function setupTitleEchoes() {
    const title = document.getElementById('title');
    const holder = title ? title.closest('.title-stage') : null;
    if (!title || !holder) return;

    for (let layer = 4; layer >= 1; layer--) {
      const echo = document.createElement('div');
      echo.className = 'title title--echo title--echo-' + layer;
      echo.setAttribute('aria-hidden', 'true');
      echo.innerHTML = title.innerHTML;
      holder.insertBefore(echo, title);
    }
  }

  function setupTrail() {
    const canvas = document.getElementById('trail');
    if (!canvas) return;

    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    if (!finePointer.matches) {
      canvas.hidden = true;
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.hidden = true;
      return;
    }

    const palette = [
      [96, 245, 255],
      [98, 126, 255],
      [199, 117, 255],
      [255, 100, 221],
      [124, 255, 200]
    ];
    const MAX_TRAIL = 50;
    const TRAIL_MS = 1000;
    const MAX_PARTICLES = 160;
    const points = [];
    const particles = [];
    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let lastFrame = 0;
    let lastSpawn = 0;
    let lastX = null;
    let lastY = null;

    const sprites = palette.map(([r, g, b]) => {
      const sprite = document.createElement('canvas');
      sprite.width = sprite.height = 64;
      const spriteCtx = sprite.getContext('2d');
      if (!spriteCtx) return sprite;
      const gradient = spriteCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, .95)`);
      gradient.addColorStop(.32, `rgba(${r}, ${g}, ${b}, .62)`);
      gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      spriteCtx.fillStyle = gradient;
      spriteCtx.fillRect(0, 0, 64, 64);
      return sprite;
    });

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }

    function colorAt(t) {
      const scaled = (((t % 1) + 1) % 1) * palette.length;
      const index = Math.floor(scaled);
      const next = (index + 1) % palette.length;
      const fraction = scaled - index;
      const a = palette[index];
      const b = palette[next];
      return `rgb(${Math.round(a[0] + (b[0] - a[0]) * fraction)}, ${Math.round(a[1] + (b[1] - a[1]) * fraction)}, ${Math.round(a[2] + (b[2] - a[2]) * fraction)})`;
    }

    function clearTrail() {
      points.length = 0;
      particles.length = 0;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      ctx.clearRect(0, 0, width, height);
    }

    function frame(now) {
      const dt = Math.min(34, lastFrame ? now - lastFrame : 16);
      lastFrame = now;

      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';

      while (points.length && now - points[0].t > TRAIL_MS) points.shift();

      if (points.length > 1) {
        const length = points.length;
        const drift = now * 0.00011;
        for (let i = 1; i < length; i++) {
          const prev = points[i - 1];
          const cur = points[i];
          const life = Math.max(0, 1 - (now - cur.t) / TRAIL_MS);
          if (life <= 0) continue;

          ctx.strokeStyle = colorAt(drift + (i / MAX_TRAIL) * 0.7);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(cur.x, cur.y);

          // Широкое мягкое свечение и яркая сердцевина.
          ctx.globalAlpha = life * life * 0.25;
          ctx.lineWidth = 1.4 + life * 7;
          ctx.stroke();

          ctx.globalAlpha = life * life * 0.70;
          ctx.lineWidth = 0.6 + life * 2.4;
          ctx.stroke();
        }
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const particle = particles[i];
        particle.age += dt;
        if (particle.age >= particle.life) {
          particles.splice(i, 1);
          continue;
        }

        if (particle.swirl) {
          const angle = particle.swirl * dt;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const vx = particle.vx * cos - particle.vy * sin;
          const vy = particle.vx * sin + particle.vy * cos;
          particle.vx = vx;
          particle.vy = vy;
        }

        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;

        const life = 1 - particle.age / particle.life;
        const size = particle.size * (0.65 + life * 0.7);
        ctx.globalAlpha = Math.pow(life, 1.6) * particle.alpha;
        ctx.drawImage(sprites[particle.color], particle.x - size * 0.5, particle.y - size * 0.5, size, size);
      }

      // Небольшое цветное свечение под самим курсором.
      const head = points[points.length - 1];
      if (head && now - head.t < 150) {
        const life = Math.max(0, 1 - (now - head.t) / 150);
        const size = 34 + life * 18;
        ctx.globalAlpha = life * 0.85;
        ctx.drawImage(sprites[0], head.x - size * 0.5, head.y - size * 0.5, size, size);
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      if (points.length > 1 || particles.length) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
        lastFrame = 0;
        ctx.clearRect(0, 0, width, height);
      }
    }

    function wake() {
      if (!raf) {
        lastFrame = 0;
        raf = requestAnimationFrame(frame);
      }
    }

    function onPointerMove(event) {
      if (!entered || reduceMotion.matches) return;
      if (event.pointerType === 'touch') return;

      const x = event.clientX;
      const y = event.clientY;
      const now = performance.now();

      if (lastX === null) {
        lastX = x;
        lastY = y;
        points.push({ x, y, t: now });
        wake();
        return;
      }

      const moved = Math.hypot(x - lastX, y - lastY);
      if (moved < 0.6) return;
      lastX = x;
      lastY = y;

      points.push({ x, y, t: now });
      while (points.length > MAX_TRAIL) points.shift();

      if (now - lastSpawn > 24) {
        lastSpawn = now;
        const count = moved > 9 ? 3 : 2;
        for (let i = 0; i < count; i++) {
          if (particles.length >= MAX_PARTICLES) break;
          const angle = Math.random() * Math.PI * 2;
          const speed = 0.025 + Math.random() * 0.15;
          particles.push({
            x: x + (Math.random() - 0.5) * 10,
            y: y + (Math.random() - 0.5) * 10,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            age: 0,
            life: 650 + Math.random() * 950,
            size: 5 + Math.random() * 11,
            color: Math.floor(Math.random() * palette.length),
            swirl: (Math.random() - 0.5) * 0.003,
            alpha: 0.45 + Math.random() * 0.35
          });
        }
      }

      wake();
    }

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTrail();
    });

    if (typeof reduceMotion.addEventListener === 'function') {
      reduceMotion.addEventListener('change', (event) => {
        if (event.matches) clearTrail();
      });
    }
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
