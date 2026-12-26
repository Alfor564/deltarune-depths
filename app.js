/* ==========================================================================
   Глубины — сценарий: привратник, музыка, послание.
   ========================================================================== */

(function () {
  'use strict';

  var RECIPIENT = 'p45max120w5@gmail.com';
  // Важно: @ в адресе не кодируем — FormSubmit ждёт именно такой путь.
  var AJAX_ENDPOINT = 'https://formsubmit.co/ajax/' + RECIPIENT;
  var TARGET_VOLUME = 0.45;
  var SEND_TIMEOUT_MS = 75000;
  var SLOW_SEND_MS = 11000;
  var SUCCESS_HOLD_MS = 3400;

  var gate = document.getElementById('gate');
  var stage = document.getElementById('stage');
  var form = document.getElementById('messageForm');
  var textarea = document.getElementById('message');
  var honeypot = form ? form.querySelector('input[name="_honey"]') : null;
  var sendButton = document.getElementById('sendButton');
  var sendLabel = sendButton ? sendButton.querySelector('.send__label') : null;
  var status = document.getElementById('status');
  var soundButton = document.getElementById('soundButton');
  var audio = document.getElementById('music');

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  var entered = false;
  var soundOn = false;
  var sendLock = false;
  var successTimer = 0;
  var slowTimer = 0;
  var outputFrame = 0;

  var audioCtx = null;
  var gainNode = null;
  var sourceNode = null;
  var audioGraphTried = false;

  init();

  /* --- Запуск ------------------------------------------------------------- */

  function init() {
    if (!gate || !stage) return;

    // Сцена закрыта, пока горит чёрный экран. Без JS эти атрибуты не ставятся —
    // тогда срабатывает <noscript>-версия, и форма остаётся рабочей.
    stage.inert = true;
    stage.setAttribute('aria-hidden', 'true');
    document.body.classList.add('is-locked');

    if (audio) {
      audio.loop = true;
      audio.volume = 1;
    } else if (soundButton) {
      soundButton.disabled = true;
    }

    seedDust();
    reflectSoundState();

    gate.addEventListener('click', enter);
    if (soundButton) soundButton.addEventListener('click', toggleSound);
    if (form) form.addEventListener('submit', onSubmit);
    if (textarea) {
      textarea.addEventListener('keydown', onTextareaKeydown);
      textarea.addEventListener('input', onTextareaInput);
    }
    if (audio) {
      audio.addEventListener('error', function () {
        soundOn = false;
        reflectSoundState();
        if (soundButton) {
          soundButton.disabled = true;
          soundButton.title = 'Музыка недоступна';
        }
      }, { once: true });
    }
  }

  function enter() {
    if (entered) return;
    entered = true;

    gate.disabled = true;
    gate.inert = true;
    gate.classList.add('is-leaving');
    gate.setAttribute('aria-hidden', 'true');

    document.body.classList.remove('is-locked');
    document.body.classList.add('is-entered');

    stage.inert = false;
    stage.removeAttribute('aria-hidden');

    if (window.Abyss && typeof window.Abyss.activate === 'function') {
      window.Abyss.activate();
    }

    startMusic(audioInDuration());
  }

  /* --- Музыка ------------------------------------------------------------- */

  function audioInDuration() {
    return reduceMotion.matches ? 800 : 3000;
  }
  function audioOutDuration() {
    return reduceMotion.matches ? 180 : 650;
  }
  function audioOnDuration() {
    return reduceMotion.matches ? 250 : 900;
  }

  function ensureAudioGraph() {
    if (gainNode) return true;
    if (audioGraphTried || !audio) return false;
    audioGraphTried = true;

    var AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;

    try {
      audioCtx = new AudioCtor();
      sourceNode = audioCtx.createMediaElementSource(audio);
      gainNode = audioCtx.createGain();
      gainNode.gain.value = 0;
      sourceNode.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      audio.volume = 1;
      return true;
    } catch (error) {
      audioCtx = null;
      sourceNode = null;
      gainNode = null;
      audio.volume = 1;
      return false;
    }
  }

  function getOutputLevel() {
    if (gainNode) return gainNode.gain.value;
    return audio ? audio.volume : 0;
  }

  function setOutputLevel(value) {
    var level = Math.max(0, Math.min(1, value));
    if (gainNode) {
      gainNode.gain.value = level;
    } else if (audio) {
      audio.volume = level;
    }
  }

  function cancelOutputFade() {
    if (outputFrame) {
      window.cancelAnimationFrame(outputFrame);
      outputFrame = 0;
    }
  }

  function fadeOutputTo(target, duration, done) {
    cancelOutputFade();

    var clamped = Math.max(0, Math.min(1, target));
    if (duration <= 0) {
      setOutputLevel(clamped);
      if (done) done();
      return;
    }

    var from = getOutputLevel();
    var started = performance.now();

    function tick(now) {
      var progress = Math.min(1, (now - started) / duration);
      var eased = progress * progress * (3 - 2 * progress);
      setOutputLevel(from + (clamped - from) * eased);

      if (progress < 1) {
        outputFrame = window.requestAnimationFrame(tick);
      } else {
        outputFrame = 0;
        if (done) done();
      }
    }

    outputFrame = window.requestAnimationFrame(tick);
  }

  function startMusic(fadeMs) {
    if (!audio) return;

    var hasGraph = ensureAudioGraph();
    if (hasGraph && audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }

    cancelOutputFade();
    setOutputLevel(0);

    var playPromise;
    try {
      playPromise = audio.play();
    } catch (error) {
      handleAudioFailure(error);
      return;
    }

    function onPlaying() {
      soundOn = true;
      reflectSoundState();
      fadeOutputTo(TARGET_VOLUME, fadeMs);
    }

    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(onPlaying).catch(handleAudioFailure);
    } else {
      onPlaying();
    }
  }

  function toggleSound() {
    if (!entered || !audio) return;

    if (soundOn && !audio.paused) {
      soundOn = false;
      reflectSoundState();
      fadeOutputTo(0, audioOutDuration(), function () {
        if (!soundOn) audio.pause();
      });
    } else {
      startMusic(audioOnDuration());
    }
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
    soundButton.setAttribute(
      'aria-label',
      (soundOn ? 'Выключить музыку' : 'Включить музыку') + ' — Another Him, Toby Fox'
    );
  }

  /* --- Пыль в воде -------------------------------------------------------- */

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function seedDust() {
    var dust = document.getElementById('dust');
    if (!dust || reduceMotion.matches) return;

    var count = Math.max(9, Math.min(20, Math.round(window.innerWidth / 78)));
    var fragment = document.createDocumentFragment();

    for (var i = 0; i < count; i++) {
      var mote = document.createElement('span');
      mote.className = 'mote';
      mote.style.left = randomBetween(2, 98).toFixed(2) + '%';
      mote.style.top = randomBetween(10, 92).toFixed(2) + '%';
      mote.style.setProperty('--size', randomBetween(1.1, 2.7).toFixed(2) + 'px');
      mote.style.setProperty('--dur', randomBetween(22, 46).toFixed(1) + 's');
      mote.style.setProperty('--delay', '-' + randomBetween(0, 46).toFixed(1) + 's');
      mote.style.setProperty('--drift', randomBetween(-38, 38).toFixed(1) + 'px');
      mote.style.setProperty('--a', randomBetween(0.14, 0.46).toFixed(2));
      fragment.appendChild(mote);
    }

    dust.appendChild(fragment);
  }

  /* --- Послание ----------------------------------------------------------- */

  function onSubmit(event) {
    event.preventDefault();
    if (sendLock) return;

    // Боту — тихая видимость успеха, живому человеку — настоящая отправка.
    if (honeypot && honeypot.value) {
      clearSuccessState();
      finishSendSuccess(textarea ? textarea.value.trim() : '');
      return;
    }

    var message = textarea ? textarea.value.trim() : '';
    if (!message) {
      clearSuccessState();
      setStatus('error', 'Сначала введите послание.');
      if (textarea) textarea.focus({ preventScroll: true });
      return;
    }

    beginSend();

    sendMessage(message).then(function () {
      finishSendSuccess(message);
    }, function (error) {
      finishSendFailure(message, error);
    }).then(function () {
      sendLock = false;
    });
  }

  function sendMessage(message) {
    // URL-encoded тело — как у обычной HTML-формы: без CORS-preflight и
    // в том же формате, который FormSubmit рекомендует для AJAX.
    var data = new URLSearchParams();
    data.set('message', message);
    data.set('_subject', 'Послание из Глубин');
    data.set('_template', 'table');
    data.set('_captcha', 'false');
    data.set('_honey', '');

    var controller = new AbortController();
    var timeoutId = window.setTimeout(function () {
      controller.abort();
    }, SEND_TIMEOUT_MS);

    return fetch(AJAX_ENDPOINT, {
      method: 'POST',
      body: data.toString(),
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
      },
      signal: controller.signal,
      keepalive: true
    }).then(function (response) {
      return response.text().then(function (text) {
        var payload = null;
        if (text) {
          try { payload = JSON.parse(text); } catch (error) { payload = null; }
        }

        if (!response.ok) {
          throw new Error('FormSubmit ответил HTTP ' + response.status);
        }
        if (!payload) {
          throw new Error('FormSubmit вернул неожиданный ответ');
        }

        var accepted = payload.success === true ||
                       payload.success === 'true' ||
                       payload.success === 'success';

        if (!accepted) {
          var rejection = new Error(payload.message || 'FormSubmit отклонил послание');
          if (/activation|activate|актив/i.test(rejection.message)) {
            rejection.code = 'activation';
          }
          throw rejection;
        }

        return payload;
      });
    }).finally(function () {
      window.clearTimeout(timeoutId);
    });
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

    sendLabel.textContent = 'Отправляю…';
    setStatus('sending', 'Послание ищет дорогу…');

    // FormSubmit иногда отвечает долго. Пусть ожидание говорит само за себя.
    slowTimer = window.setTimeout(function () {
      if (!sendLock) return;
      if (status && status.dataset.state === 'sending') {
        setStatus('sending', 'Глубина думает дольше обычного…');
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
    sendLabel.textContent = 'Услышано';

    setStatus('success', 'Послание ушло в глубины.');

    if (textarea && textarea.value.trim() === message) {
      textarea.value = '';
    }

    clearTimeout(successTimer);
    successTimer = window.setTimeout(function () {
      sendButton.classList.remove('is-sent');
      form.classList.remove('is-sent');
      if (!sendLock) sendLabel.textContent = 'Отправить';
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
    sendLabel.textContent = 'Отправить';

    var mailto = 'mailto:' + RECIPIENT +
      '?subject=' + encodeURIComponent('Послание из Глубин') +
      '&body=' + encodeURIComponent(message);

    if (error && error.code === 'activation') {
      setStatusWithLink(
        'error',
        'Форма ещё не подтверждена. Владельцу отправлено письмо для активации.',
        'Написать письмом',
        mailto
      );
    } else if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      setStatusWithLink(
        'error',
        'Глубина долго не отвечает. Попробуйте ещё раз или отправьте письмом.',
        'Отправить письмом',
        mailto
      );
    } else {
      setStatusWithLink('error', 'Не удалось доставить послание.', 'Отправить письмом', mailto);
    }

    console.warn('[Глубины] Послание не отправлено:', error);
  }

  function clearSuccessState() {
    clearTimeout(successTimer);
    successTimer = 0;
    if (form) form.classList.remove('is-sent');
    if (sendButton) sendButton.classList.remove('is-sent');
    if (sendLabel) sendLabel.textContent = 'Отправить';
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

    var link = document.createElement('a');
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
