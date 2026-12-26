/* ==========================================================================
   Глубины — живая вода на WebGL.
   Оригинальное изображение «дышит»: лёгкая рябь, медленный зум и холодный
   блик на гребнях. Если WebGL недоступен, остаётся статичный CSS-фон.
   ========================================================================== */

(function () {
  'use strict';

  var canvas = document.getElementById('abyss');
  if (!canvas) return;

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var gl = null;
  var program = null;
  var texture = null;
  var uniforms = null;
  var vertexBuffer = null;
  var rafId = 0;
  var startedAt = 0;
  var ready = false;
  var active = false;
  var failed = false;
  var resizeQueued = false;
  var texWidth = 1;
  var texHeight = 1;

  var VERTEX_SHADER = [
    'attribute vec2 aPos;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = aPos * 0.5 + 0.5;',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAGMENT_SHADER = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes;',
    'uniform vec2 uTexRes;',
    'uniform float uTime;',
    'uniform float uMotion;',
    '',
    'void main() {',
    '  vec2 ratio = uRes / uTexRes;',
    '  float cover = max(ratio.x, ratio.y);',
    '  vec2 visible = uRes / (uTexRes * cover);',
    '  vec2 start = (vec2(1.0) - visible) * 0.5;',
    '  vec2 center = vec2(0.5);',
    '  float t = uTime * uMotion;',
    '',
    '  vec2 base = start + vUv * visible;',
    '  // Дыхание только приближает кадр, чтобы по краям не было пустоты.',
    '  float breathe = 0.008 * (0.5 - 0.5 * cos(t * 0.22));',
    '  base = center + (base - center) * (1.0 - breathe);',
    '',
    '  vec2 p = base;',
    '  p.x += sin(base.y * 15.0 + t * 0.52) * 0.0018 + sin(base.y * 39.0 - t * 0.33) * 0.0007;',
    '  p.y += sin(base.x * 19.0 + t * 0.40) * 0.0013 + cos(base.x * 47.0 + t * 0.26) * 0.0005;',
    '',
    '  vec3 col = texture2D(uTex, p).rgb;',
    '  vec2 refract = p + vec2(',
    '    sin(base.y * 26.0 + t * 0.62),',
    '    cos(base.x * 29.0 - t * 0.48)',
    '  ) * 0.0018;',
    '  vec3 second = texture2D(uTex, refract).rgb;',
    '  col = mix(col, second, 0.26);',
    '',
    '  // Холодный блик на светлых гребнях волн.',
    '  float lum = dot(col, vec3(0.299, 0.587, 0.114));',
    '  float crest = smoothstep(0.30, 0.78, lum);',
    '  float shimmer = 0.5 + 0.5 * sin(base.y * 42.0 + base.x * 13.0 + t * 0.9);',
    '  col += vec3(0.32, 0.42, 0.82) * crest * shimmer * 0.065;',
    '',
    '  col = col * vec3(0.98, 1.0, 1.045) + vec3(0.005, 0.008, 0.02);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  function fail(reason) {
    if (failed) return;
    failed = true;
    window.cancelAnimationFrame(rafId);
    rafId = 0;
    canvas.classList.remove('is-ready');
    canvas.classList.add('is-hidden');
    if (reason) console.warn('[Глубины] WebGL-фон отключён:', reason);
  }

  function compile(type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(shader) || 'unknown shader error';
      gl.deleteShader(shader);
      throw new Error(log);
    }
    return shader;
  }

  function buildProgram() {
    var vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    var fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    var next = gl.createProgram();
    gl.attachShader(next, vertex);
    gl.attachShader(next, fragment);
    gl.bindAttribLocation(next, 0, 'aPos');
    gl.linkProgram(next);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
      var log = gl.getProgramInfoLog(next) || 'unknown link error';
      gl.deleteProgram(next);
      throw new Error(log);
    }
    return next;
  }

  function uploadTexture(image) {
    texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    texWidth = image.naturalWidth || image.width || 1;
    texHeight = image.naturalHeight || image.height || 1;
  }

  function resize() {
    if (!gl || !program || !uniforms) return;

    var cap = window.innerWidth < 700 ? 1.25 : 1.5;
    var dpr = Math.min(window.devicePixelRatio || 1, cap);
    var w = Math.max(1, Math.round(window.innerWidth * dpr));
    var h = Math.max(1, Math.round(window.innerHeight * dpr));

    // Ограничиваем число пикселей, чтобы 4K-экраны не грелись зря.
    var maxPixels = 2560 * 1440;
    if (w * h > maxPixels) {
      var k = Math.sqrt(maxPixels / (w * h));
      w = Math.max(1, Math.round(w * k));
      h = Math.max(1, Math.round(h * k));
    }

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.uniform2f(uniforms.res, w, h);
  }

  function render(time) {
    if (!ready || !gl || failed) return;
    gl.useProgram(program);
    gl.uniform1f(uniforms.time, time || 0);
    gl.uniform2f(uniforms.texRes, texWidth, texHeight);
    gl.uniform2f(uniforms.res, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function loop(timestamp) {
    if (!active || failed) {
      rafId = 0;
      return;
    }
    if (!startedAt) startedAt = timestamp;
    render((timestamp - startedAt) / 1000);
    rafId = window.requestAnimationFrame(loop);
  }

  function start() {
    if (!ready || failed || rafId) return;

    if (reduceMotion.matches) {
      render(0);
      return;
    }

    active = true;
    startedAt = 0;
    rafId = window.requestAnimationFrame(loop);
  }

  function activate() {
    active = true;
    if (ready) start();
  }

  function onResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    window.requestAnimationFrame(function () {
      resizeQueued = false;
      if (!ready || failed) return;
      resize();
      if (!rafId) render(reduceMotion.matches || !active ? 0 : (performance.now() - startedAt) / 1000);
    });
  }

  function setup(image) {
    try {
      var options = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: 'low-power'
      };
      gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
      if (!gl) {
        fail('WebGL is not supported');
        return;
      }

      program = buildProgram();
      uploadTexture(image);

      var buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      vertexBuffer = buffer;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      uniforms = {
        time: gl.getUniformLocation(program, 'uTime'),
        res: gl.getUniformLocation(program, 'uRes'),
        texRes: gl.getUniformLocation(program, 'uTexRes'),
        tex: gl.getUniformLocation(program, 'uTex'),
        motion: gl.getUniformLocation(program, 'uMotion')
      };

      if (!uniforms.time || !uniforms.res || !uniforms.texRes || !uniforms.tex || !uniforms.motion) {
        throw new Error('Не все uniform-переменные нашлись в шейдере');
      }

      gl.useProgram(program);
      gl.uniform1i(uniforms.tex, 0);
      gl.uniform1f(uniforms.motion, reduceMotion.matches ? 0 : 1);

      // Если пользователь включил «меньше движения» уже после старта — гасим рябь.
      if (typeof reduceMotion.addEventListener === 'function') {
        reduceMotion.addEventListener('change', function (event) {
          gl.useProgram(program);
          gl.uniform1f(uniforms.motion, event.matches ? 0 : 1);
          if (event.matches) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
            render(0);
          } else if (active) {
            start();
          }
        });
      }

      resize();
      ready = true;
      canvas.classList.add('is-ready');

      if (active) start();
      else render(0);

      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('orientationchange', onResize, { passive: true });
    } catch (error) {
      fail(error && error.message ? error.message : String(error));
    }
  }

  function init() {
    var image = new Image();
    image.decoding = 'async';
    image.onload = function () { setup(image); };
    image.onerror = function () { fail('Не удалось загрузить фоновое изображение'); };

    // На вертикальных экранах берём специально собранную высокую версию.
    image.src = window.innerWidth / Math.max(window.innerHeight, 1) < 0.8
      ? 'assets/abyss-tall.webp'
      : 'assets/abyss-wide.webp';
  }

  canvas.addEventListener('webglcontextlost', function (event) {
    event.preventDefault();
    window.cancelAnimationFrame(rafId);
    rafId = 0;
    ready = false;
    fail('Контекст WebGL потерян');
  }, false);

  // Небольшая пауза, когда вкладка скрыта: не жжём батарею в фоне.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (active && ready && !reduceMotion.matches && !failed) {
      start();
    }
  });

  window.Abyss = { activate: activate };
  init();
})();
