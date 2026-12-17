/* FotoRayosX · Lógica de la aplicación */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const M = window.PixelMeta;

  const state = { file: null, bitmap: null, srcURL: null, outURL: null, meta: null, scale: 2, zoom: 1, busy: false };
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const MAX_PIXELS = isIOS ? 16_000_000 : 36_000_000; // límite seguro de canvas en móviles

  /* ---------------- Carga ---------------- */
  const drop = $('#drop'), input = $('#file');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') input.click(); });
  input.addEventListener('change', () => input.files[0] && loadFile(input.files[0]));
  ['dragenter', 'dragover'].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  document.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
  document.addEventListener('paste', (e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/')); if (it) loadFile(it.getAsFile()); });
  $('#btnNew').addEventListener('click', () => { input.value = ''; input.click(); });
  // Selector de archivos sin filtro de imagen: en Android abre "Archivos" en vez del selector de fotos,
  // que borra las coordenadas GPS por privacidad.
  const raw = $('#fileRaw');
  raw.addEventListener('change', () => raw.files[0] && loadFile(raw.files[0]));
  $('#btnRaw').addEventListener('click', (e) => { e.preventDefault(); raw.value = ''; raw.click(); });
  $('#btnNewRaw').addEventListener('click', () => { raw.value = ''; raw.click(); });

  async function loadFile(file) {
    if (state.busy) return;
    state.file = file;
    if (state.srcURL) URL.revokeObjectURL(state.srcURL);
    if (state.outURL) { URL.revokeObjectURL(state.outURL); state.outURL = null; }
    state.srcURL = URL.createObjectURL(file);
    state.bitmap = null;

    drop.hidden = true; $('#rawHint').hidden = true; $('#workspace').hidden = false;
    $('#result').hidden = true;
    $('#fbName').textContent = file.name || 'imagen';
    $('#fbMeta').textContent = M.fmtBytes(file.size) + ' · leyendo…';
    $('#thumb').src = state.srcURL;

    // Decodificar imagen (respeta la orientación EXIF)
    try {
      state.bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      try {
        state.bitmap = await new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = state.srcURL; });
      } catch (e2) { state.bitmap = null; }
    }
    const w = state.bitmap ? (state.bitmap.naturalWidth || state.bitmap.width) : 0;
    const h = state.bitmap ? (state.bitmap.naturalHeight || state.bitmap.height) : 0;
    state.w = w; state.h = h;
    $('#noDecode').hidden = !!state.bitmap;
    applyMode();
    $('#fbMeta').textContent = M.fmtBytes(file.size) + (w ? ` · ${w} × ${h} px` : '');
    updateOutSize();

    // Metadatos
    try {
      state.meta = await M.read(file);
      renderMeta(state.meta);
    } catch (e) {
      console.error(e);
      $('#summary').innerHTML = '<div class="alert warn">No se pudieron leer los metadatos de este archivo.</div>';
    }
  }

  /* ---------------- Pestañas ---------------- */
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $('#tab-enhance').hidden = t.dataset.tab !== 'enhance';
    $('#tab-meta').hidden = t.dataset.tab !== 'meta';
  }));

  /* ---------------- Controles ---------------- */
  segment('#scaleSeg', (v) => { state.scale = +v; updateOutSize(); });
  state.mode = 'fast';
  const CFG = window.FOTORAYOSX_CONFIG || {};
  const MODE_HELP = {
    fast: 'Instantánea. Amplía y enfoca bordes, pero no inventa detalle: lo borroso sigue borroso.',
    ai: 'Una IA reconstruye detalle (letras, bordes, texturas) dentro de tu teléfono. Gratis y privada; tarda más. Ideal para fotos pequeñas o de WhatsApp.',
    server: CFG.API_URL ? 'La foto se envía a nuestro servidor de IA, se mejora y se borra. Más potente y rápida.' : '🔜 Próximamente: IA más potente en nuestro servidor.'
  };
  segment('#modeSeg', (v) => { state.mode = v; applyMode(); });
  function applyMode() {
    $('#modeHelp').textContent = MODE_HELP[state.mode];
    $('#fastOpts').hidden = state.mode !== 'fast';
    const off = state.mode === 'server' && !CFG.API_URL;
    $('#btnEnhance').disabled = off || !state.bitmap;
    $('#btnEnhance').textContent = off ? 'Disponible pronto' : (state.mode === 'fast' ? 'Mejorar imagen' : 'Mejorar con IA');
    updateOutSize();
  }
  applyMode();
  segment('#zoomSeg', (v) => setZoom(+v), 'z');
  $('#sharp').addEventListener('input', (e) => { $('#sharpOut').textContent = e.target.value; });
  $('#quality').addEventListener('input', (e) => { $('#qOut').textContent = e.target.value; });
  $('#fmt').addEventListener('change', (e) => {
    const lossy = e.target.value !== 'image/png';
    $('#quality').hidden = !lossy; $('#qLabel').hidden = !lossy;
  });

  function segment(sel, cb, attr = 'v') {
    const root = $(sel);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      root.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      cb(b.dataset[attr]);
    });
  }

  const AI_MAX_INPUT = 9_000_000;
  function targetSize() {
    if (state.mode === 'ai') {
      // La IA solo amplía en pasos exactos (2×, 3×, 4×): elegimos el mayor que quepa en memoria
      let k = state.scale;
      while (k > 2 && state.w * state.h * k * k > MAX_PIXELS) k--;
      const fits = state.w * state.h * k * k <= MAX_PIXELS && state.w * state.h <= AI_MAX_INPUT;
      return { W: state.w * k, H: state.h * k, s: k, limited: k !== state.scale, tooBig: !fits };
    }
    let s = state.scale;
    const px = state.w * state.h * s * s;
    let limited = false;
    if (px > MAX_PIXELS) { s = Math.sqrt(MAX_PIXELS / (state.w * state.h)); limited = true; }
    s = Math.max(1, s);
    return { W: Math.round(state.w * s), H: Math.round(state.h * s), s, limited };
  }
  function updateOutSize() {
    if (!state.w) { $('#outSize').textContent = ''; return; }
    const t = targetSize();
    if (t.tooBig) { $('#outSize').textContent = `Esta foto ya es grande (${(state.w * state.h / 1e6).toFixed(1)} MP) para la IA del teléfono. Usa ⚡ Rápida o ☁️ IA en servidor.`; return; }
    let txt = `Resultado: ${t.W} × ${t.H} px (${(t.W * t.H / 1e6).toFixed(1)} MP)` +
      (t.limited ? ` · ajustado a ${Number.isInteger(t.s) ? t.s : t.s.toFixed(2)}× por el límite de memoria de este dispositivo` : '');
    if (state.mode === 'ai' && state.w * state.h > 1_500_000) txt += ' · ⏳ foto grande: la IA puede tardar varios minutos';
    $('#outSize').textContent = txt;
  }

  /* ---------------- Mejora ---------------- */
  let worker;
  function runWorker(msg) {
    if (!worker) worker = new Worker('js/worker.js');
    return new Promise((ok, ko) => {
      worker.onmessage = (e) => {
        const d = e.data;
        if (d.type === 'progress') progress(d.stage === 'denoise' ? 0.05 + d.p * 0.25 : 0.65 + d.p * 0.3);
        else if (d.type === 'done') ok(d.buffer);
        else if (d.type === 'error') ko(new Error(d.message));
      };
      worker.onerror = (e) => ko(e);
      worker.postMessage(msg, [msg.buffer]);
    });
  }
  function progress(p, label) {
    const el = $('#progress'); el.hidden = false;
    el.firstElementChild.style.width = Math.round(p * 100) + '%';
    if (label) el.lastElementChild.textContent = label;
  }
  const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  $('#btnEnhance').addEventListener('click', enhance);

  async function enhanceFast(W, H) {
      const w = state.w, h = state.h;
      const denoiseOn = $('#denoise').checked, auto = $('#autocolor').checked;
      const sharpVal = +$('#sharp').value;

      // 1) Preparar a resolución original
      progress(0.03, 'Preparando…'); await tick();
      let c = document.createElement('canvas'); c.width = w; c.height = h;
      let ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(state.bitmap, 0, 0, w, h);
      if (denoiseOn || auto) {
        progress(0.06, denoiseOn ? 'Reduciendo ruido…' : 'Ajustando color…');
        const id = ctx.getImageData(0, 0, w, h);
        const buf = await runWorker({ type: 'pre', buffer: id.data.buffer, w, h, denoise: denoiseOn, autocolor: auto });
        ctx.putImageData(new ImageData(new Uint8ClampedArray(buf), w, h), 0, 0);
      }

      // 2) Ampliación por pasos (máx. 2× por paso = interpolación más limpia)
      progress(0.35, 'Ampliando…'); await tick();
      let cw = w, ch = h;
      while (cw < W || ch < H) {
        const nw = Math.min(W, cw * 2), nh = Math.min(H, ch * 2);
        const n = document.createElement('canvas'); n.width = nw; n.height = nh;
        const nctx = n.getContext('2d', { willReadFrequently: true });
        nctx.imageSmoothingEnabled = true; nctx.imageSmoothingQuality = 'high';
        nctx.drawImage(c, 0, 0, nw, nh);
        c.width = c.height = 0; // libera memoria
        c = n; ctx = nctx; cw = nw; ch = nh;
        progress(0.35 + 0.25 * (cw / W)); await tick();
      }

      // 3) Nitidez a resolución final
      if (sharpVal > 0) {
        progress(0.62, 'Recuperando detalle…');
        const id = ctx.getImageData(0, 0, W, H);
        const factor = W / w;
        const radius = Math.max(1, Math.round(factor * 0.7));
        const amount = (sharpVal / 100) * (0.9 + factor * 0.35);
        const buf = await runWorker({ type: 'sharpen', buffer: id.data.buffer, w: W, h: H, amount, radius });
        ctx.putImageData(new ImageData(new Uint8ClampedArray(buf), W, H), 0, 0);
      }

      return c;
  }

  /* ---- IA en el teléfono (ESRGAN con TensorFlow.js, todo local) ---- */
  const loadScript = (src) => new Promise((ok, ko) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => ko(new Error('No se pudo cargar ' + src)); document.head.appendChild(el); });
  let aiReady = null; const upscalers = {};
  function loadAI() {
    if (!aiReady) aiReady = (async () => {
      await loadScript('js/vendor/tf.min.js');
      await loadScript('js/vendor/default-model.min.js');
      await loadScript('js/vendor/upscaler.min.js');
      await loadScript('js/vendor/esrgan-medium.min.js');
      try { await tf.setBackend('webgl'); } catch (e) { await tf.setBackend('cpu'); }
      await tf.ready();
    })().catch((e) => { aiReady = null; throw e; });
    return aiReady;
  }
  async function enhanceAI(k) {
    progress(0.02, 'Cargando la IA (solo la primera vez)…'); await tick();
    await loadAI();
    if (!upscalers[k]) {
      upscalers[k] = new Upscaler({ model: Object.assign({}, ESRGANMedium['x' + k], { path: `models/esrgan-medium/x${k}/model.json` }) });
      await upscalers[k].warmup([{ patchSize: 64, padding: 4 }]).catch(() => {});
    }
    const w = state.w, h = state.h;
    const src = document.createElement('canvas'); src.width = w; src.height = h;
    src.getContext('2d').drawImage(state.bitmap, 0, 0, w, h);
    progress(0.08, 'La IA está reconstruyendo detalle…'); await tick();
    const input = tf.browser.fromPixels(src);
    const t1 = performance.now();
    let out;
    try {
      out = await upscalers[k].upscale(input, {
        output: 'tensor', patchSize: 64, padding: 4, awaitNextFrame: true,
        progress: (p) => {
          const el = (performance.now() - t1) / 1000; const left = p > 0.02 ? el / p - el : 0;
          progress(0.08 + p * 0.86, `IA: ${Math.round(p * 100)} %` + (left > 3 ? ` · faltan ~${left < 60 ? Math.round(left) + ' s' : Math.round(left / 60) + ' min'}` : ''));
        }
      });
    } finally { input.dispose(); }
    const c = document.createElement('canvas'); c.width = out.shape[1]; c.height = out.shape[0];
    const clipped = tf.tidy(() => out.clipByValue(0, 255).round().toInt());
    await tf.browser.toPixels(clipped, c);
    clipped.dispose(); out.dispose();
    return c;
  }

  /* ---- IA en servidor (se activa al configurar API_URL en js/config.js) ---- */
  async function enhanceServer(k) {
    progress(0.1, 'Enviando la foto al servidor…'); await tick();
    const fd = new FormData(); fd.append('image', state.file, state.file.name || 'imagen'); fd.append('scale', String(k));
    const res = await fetch(CFG.API_URL.replace(/\/$/, '') + '/api/mejorar', { method: 'POST', body: fd });
    if (res.status === 429) throw new Error('cupo');
    if (!res.ok) throw new Error('servidor ' + res.status);
    const left = res.headers.get('X-Cupo-Restante');
    progress(0.85, 'Recibiendo la imagen mejorada…');
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (left != null) setTimeout(() => toast(`Mejoras con IA disponibles hoy: ${left}`), 1200);
    return c;
  }

  async function enhance() {
    if (!state.bitmap || state.busy) return;
    const t = targetSize();
    if (t.tooBig) { toast('Foto muy grande para la IA del teléfono'); return; }
    state.busy = true; $('#btnEnhance').disabled = true;
    const t0 = performance.now();
    try {
      const w = state.w, h = state.h;
      let c;
      if (state.mode === 'ai') c = await enhanceAI(t.s);
      else if (state.mode === 'server') c = await enhanceServer(t.s);
      else c = await enhanceFast(t.W, t.H);
      const W = c.width, H = c.height;

      // 4) Exportar
      progress(0.96, 'Generando archivo…'); await tick();
      const type = $('#fmt').value; const q = +$('#quality').value / 100;
      let blob = await new Promise((r) => c.toBlob(r, type, q));
      if (!blob) blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      c.width = c.height = 0;
      if (state.outURL) URL.revokeObjectURL(state.outURL);
      state.outURL = URL.createObjectURL(blob);

      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type] || 'png';
      const base = (state.file.name || 'imagen').replace(/\.[^.]+$/, '');
      state.outBlob = blob;
      const a = $('#btnDownload'); a.href = state.outURL; a.download = `${base}_fotorayosx_${(W / w).toFixed(0)}x.${ext}`;
      $('#imgAfter').src = state.outURL; $('#imgBefore').src = state.srcURL;
      $('#resultInfo').textContent = `${w}×${h} → ${W}×${H} px · ${M.fmtBytes(blob.size)} · ${((performance.now() - t0) / 1000).toFixed(1)} s`;
      $('#result').hidden = false;
      progress(1, '¡Listo!');
      setTimeout(() => { $('#progress').hidden = true; }, 900);
      setSplit(50); setZoom(1, true);
      $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.error(e);
      const m = String(e && e.message);
      toast(m === 'cupo' ? 'Se agotaron las mejoras con IA de hoy. Prueba mañana o usa ⚡ Rápida.'
        : state.mode === 'server' ? 'El servidor de IA no respondió. Intenta de nuevo.'
        : state.mode === 'ai' ? 'La IA no pudo con esta foto en este teléfono: prueba 2× o ⚡ Rápida.'
        : 'No se pudo procesar: prueba con una ampliación menor.');
      $('#progress').hidden = true;
    } finally {
      state.busy = false; applyMode();
    }
  }

  /* ---------------- Comparador ---------------- */
  const cmp = $('#cmp'), clip = $('#beforeClip'), handle = $('#handle'), split = $('#split');
  function setSplit(v) {
    v = Math.max(0, Math.min(100, v)); split.value = v;
    clip.style.width = v + '%'; handle.style.left = v + '%';
  }
  split.addEventListener('input', () => setSplit(+split.value));
  let dragging = false;
  const fromEvent = (e) => { const r = cmp.getBoundingClientRect(); setSplit(((e.clientX - r.left) / r.width) * 100); };
  cmp.addEventListener('pointerdown', (e) => { if (state.zoom > 1) return; dragging = true; cmp.setPointerCapture(e.pointerId); fromEvent(e); });
  cmp.addEventListener('pointermove', (e) => dragging && fromEvent(e));
  cmp.addEventListener('pointerup', () => { dragging = false; });
  function setZoom(z, reset) {
    state.zoom = z;
    cmp.style.width = z * 100 + '%';
    cmp.classList.toggle('zoomed', z > 1);
    if (reset) $('#zoomSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.z === '1'));
    const sc = $('#cmpScroll');
    requestAnimationFrame(() => { sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) / 2; sc.scrollTop = (sc.scrollHeight - sc.clientHeight) / 2; });
  }

  /* ---------------- Metadatos ---------------- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function card(title, rows) {
    const items = rows.filter(([, v]) => v != null && v !== '' && v !== 'undefined');
    if (!items.length) return '';
    return `<div class="card"><h3>${title}</h3><dl class="kv">${items.map(([k, v, raw]) =>
      `<dt>${esc(k)}</dt><dd>${raw ? v : esc(M.fmtValue(v))}</dd>`).join('')}</dl></div>`;
  }

  function exposureText(t) {
    if (Array.isArray(t) || ArrayBuffer.isView(t)) t = t[1] ? t[0] / t[1] : t[0];
    t = Number(t); if (!t || !isFinite(t)) return null;
    return t >= 1 ? +t.toFixed(1) + ' s' : '1/' + Math.round(1 / t) + ' s';
  }

  function renderMeta(r) {
    const P = (...k) => M.pick(r, ...k);
    const st = r.structure || {};
    const w = state.w || st.width || P('ImageWidth', 'ExifImageWidth');
    const h = state.h || st.height || P('ImageHeight', 'ExifImageHeight');
    const g = w && h ? M.gcd(w, h) : 1;
    const xres = P('XResolution'), unit = P('ResolutionUnit');

    let html = '';
    html += card('📄 Archivo', [
      ['Nombre', r.file.name], ['Formato real', r.file.format], ['Tipo MIME', r.file.mime], ['Tamaño', r.file.sizeText],
      ['Modificado', r.file.lastModified],
      ['Extensión coincide', mismatch(r.file) ? '⚠️ No: la extensión no corresponde al contenido' : 'Sí'],
      ['SHA-256', r.file.sha256 ? `<code style="font-size:11px">${r.file.sha256.slice(0, 16)}…${r.file.sha256.slice(-8)}</code>` : null, true]
    ]);
    html += card('🖼️ Imagen', [
      ['Dimensiones', w ? `${w} × ${h} px` : null], ['Megapíxeles', w ? (w * h / 1e6).toFixed(2) + ' MP' : null],
      ['Relación de aspecto', w ? `${w / g}:${h / g}` + (w / g > 50 ? ` (≈ ${(w / h).toFixed(2)}:1)` : '') : null],
      ['Orientación EXIF', P('Orientation')], ['Resolución', xres > 1 ? `${xres} ppp${unit && unit !== 'inches' ? ' (' + unit + ')' : ''}` : st.dpi],
      ['Espacio de color', P('ColorSpace') || st.srgb && 'sRGB'], ['Perfil ICC', P('ProfileDescription', 'Description') || st.iccName],
      ['Bits por canal', st.precision || st.bitDepth || P('BitDepth', 'BitsPerSample')], ['Tipo de color', st.colorType],
      ['Codificación', st.sof || st.compression], ['Submuestreo', st.subsampling],
      ['Calidad JPEG estimada', st.quality != null ? st.quality + ' / 100' : null],
      ['Animada', st.animated ? `Sí${st.frames ? ' · ' + st.frames + ' fotogramas' : ''}` : null]
    ]);
    html += card('📷 Cámara', [
      ['Marca', P('Make')], ['Modelo', P('Model')], ['Objetivo', P('LensModel', 'Lens', 'LensInfo')], ['Marca objetivo', P('LensMake')],
      ['Nº de serie cámara', P('BodySerialNumber', 'SerialNumber')], ['Propietario', P('CameraOwnerName', 'OwnerName')]
    ]);
    const fn = P('FNumber'), fl = P('FocalLength'), fl35 = P('FocalLengthIn35mmFormat');
    html += card('⚙️ Ajustes de captura', [
      ['Fecha original', P('DateTimeOriginal', 'CreateDate', 'DateCreated')], ['Zona horaria', P('OffsetTimeOriginal', 'OffsetTime')],
      ['Exposición', exposureText(P('ExposureTime'))], ['Apertura', fn ? 'ƒ/' + fn : null], ['ISO', P('ISO', 'ISOSpeedRatings', 'PhotographicSensitivity')],
      ['Distancia focal', fl ? fl + ' mm' + (fl35 ? ` (${fl35} mm equiv. 35 mm)` : '') : null],
      ['Flash', P('Flash')], ['Programa', P('ExposureProgram')], ['Modo de exposición', P('ExposureMode')],
      ['Compensación', P('ExposureBiasValue') != null ? P('ExposureBiasValue') + ' EV' : null], ['Medición', P('MeteringMode')],
      ['Balance de blancos', P('WhiteBalance')], ['Tipo de escena', P('SceneCaptureType')], ['Distancia sujeto', P('SubjectDistance')],
      ['Zoom digital', P('DigitalZoomRatio')]
    ]);
    const gpsZero = r.gps && r.gps.latitude === 0 && r.gps.longitude === 0;
    if (gpsZero) r.gps = null;
    if (!(r.gps && r.gps.latitude != null)) {
      const hadGpsBlock = gpsZero || !!(r.exif && r.exif.gps);
      const fromCamera = !!P('Make', 'Model');
      let why;
      if (hadGpsBlock) why = 'La foto tenía un bloque de ubicación, pero llegó <b>vacío</b>: el teléfono o la app que la entregó borró las coordenadas.';
      else if (fromCamera) why = 'La foto viene de una cámara, pero <b>no trae coordenadas</b>. Casi siempre es porque la ubicación de la cámara estaba apagada, o porque Android/WhatsApp/redes sociales las borraron al compartir o al elegir la foto.';
      else why = 'Este archivo <b>no contiene datos de ubicación</b> (normal en capturas de pantalla, imágenes descargadas, de WhatsApp o redes sociales).';
      html += `<div class="card"><h3>📍 Ubicación</h3><p class="muted" style="margin:0 0 8px">${why}</p>
        <p class="muted tiny" style="margin:0">Para ver el GPS: activa <b>Guardar ubicación</b> en la app de Cámara, toma la foto y súbela desde <b>Archivos → DCIM/Camera</b> (no desde Galería ni WhatsApp). En Android, el selector de "Fotos" puede quitar la ubicación por privacidad.</p></div>`;
    } else {
      const { latitude: la, longitude: lo } = r.gps;
      const alt = P('GPSAltitude'), dir = P('GPSImgDirection'), spd = P('GPSSpeed');
      html += card('📍 Ubicación', [
        ['Latitud', la.toFixed(6)], ['Longitud', lo.toFixed(6)], ['Altitud', alt != null ? Math.round(alt) + ' m' : null],
        ['Dirección de la cámara', dir != null ? Math.round(dir) + '°' : null], ['Velocidad', spd],
        ['Fecha/hora GPS', P('GPSDateStamp') ? P('GPSDateStamp') + ' ' + (P('GPSTimeStamp') || '') : null],
        ['Mapa', `<a class="link" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${la},${lo}">Google Maps</a> · <a class="link" target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=16/${la}/${lo}">OpenStreetMap</a>`, true]
      ]);
    }
    const kw = P('Keywords', 'subject');
    const aiSrc = String(P('DigitalSourceType') || '');
    const sdParams = st.text && (st.text.parameters || st.text.prompt || st.text.Dream || st.text.workflow);
    html += card('✍️ Autoría y edición', [
      ['Software', P('Software', 'CreatorTool')], ['Autor', P('Artist', 'Creator', 'By-line', 'creator')], ['Copyright', P('Copyright', 'CopyrightNotice', 'rights')],
      ['Título', P('ObjectName', 'title', 'Headline')], ['Descripción', P('ImageDescription', 'Caption-Abstract', 'description', 'UserComment')],
      ['Palabras clave', Array.isArray(kw) ? kw.join(', ') : kw], ['Valoración', P('Rating') != null ? '★'.repeat(Math.max(0, Math.min(5, +P('Rating') || 0))) || '0' : null],
      ['Ciudad / País', [P('City'), P('Province-State', 'State'), P('Country-PrimaryLocationName', 'Country')].filter(Boolean).join(', ') || null],
      ['Última edición', P('ModifyDate', 'MetadataDate')],
      ['Origen digital', /trainedAlgorithmic|compositeWithTrained|algorithmic/i.test(aiSrc) ? '🤖 Indica contenido generado o editado con IA' : null],
      ['Credenciales C2PA', st.c2pa ? 'Presentes (historial de procedencia)' : null],
      ['Parámetros de generación IA', sdParams ? String(sdParams).slice(0, 300) + (String(sdParams).length > 300 ? '…' : '') : null]
    ]);
    $('#summary').innerHTML = html || '<div class="alert warn">Este archivo no contiene metadatos de cámara. Abajo tienes toda la información técnica disponible.</div>';

    // Alerta de privacidad
    const priv = [];
    if (r.gps && r.gps.latitude != null) priv.push('la <b>ubicación GPS exacta</b> donde se tomó');
    if (P('BodySerialNumber', 'SerialNumber')) priv.push('el <b>número de serie</b> de la cámara');
    if (P('CameraOwnerName', 'OwnerName', 'Artist')) priv.push('el <b>nombre del propietario</b>');
    $('#privacy').hidden = !priv.length;
    $('#privacy').innerHTML = priv.length ? `⚠️ Esta imagen revela ${priv.join(', ')}. Si la compartes tal cual, otros podrán verlo. La versión mejorada que descargues desde FotoRayosX no incluye estos datos.` : '';

    // Miniatura incrustada
    $('#thumbCard').hidden = !r.thumbUrl;
    if (r.thumbUrl) $('#embThumb').src = r.thumbUrl;

    renderAll(r.groups, '');
    analyzeColor();
  }

  function mismatch(f) {
    const map = { jpg: 'JPEG', jpeg: 'JPEG', jfif: 'JPEG', png: 'PNG', gif: 'GIF', webp: 'WebP', bmp: 'BMP', avif: 'AVIF', heic: 'HEIC', heif: 'HEIC', tif: 'TIFF', tiff: 'TIFF' };
    const exp = map[f.ext]; return exp && f.format !== 'Desconocido' && !f.format.startsWith(exp);
  }

  function renderAll(groups, q) {
    q = q.trim().toLowerCase();
    let total = 0, shown = 0;
    const html = Object.entries(groups).map(([name, obj]) => {
      const rows = Object.entries(obj).map(([k, v]) => [k, M.fmtValue(v)]);
      total += rows.length;
      const f = q ? rows.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q)) : rows;
      shown += f.length;
      if (!f.length) return '';
      return `<details class="group" ${q || name === 'Archivo' ? 'open' : ''}><summary>${esc(name)} <span>${f.length}</span></summary>
        <table class="meta">${f.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table></details>`;
    }).join('');
    $('#metaAll').innerHTML = html || '<p class="muted">Sin resultados.</p>';
    $('#metaCount').textContent = q ? `${shown} de ${total}` : `${total} campos`;
  }
  $('#metaSearch').addEventListener('input', (e) => state.meta && renderAll(state.meta.groups, e.target.value));

  function metaJSON() {
    return JSON.stringify(state.meta.groups, (k, v) => (v instanceof Uint8Array || (v && v.buffer instanceof ArrayBuffer && v.byteLength != null)) ? `[binario ${v.byteLength} B]` : v, 2);
  }
  $('#btnCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(metaJSON()); toast('Metadatos copiados'); } catch { toast('No se pudo copiar'); }
  });
  $('#btnJson').addEventListener('click', async () => {
    const name = (state.file.name || 'imagen').replace(/\.[^.]+$/, '') + '_metadatos.json';
    if (isNative()) return saveNative(new Blob([metaJSON()], { type: 'application/json' }), name);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([metaJSON()], { type: 'application/json' }));
    a.download = (state.file.name || 'imagen').replace(/\.[^.]+$/, '') + '_metadatos.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  /* ---------------- Análisis de color ---------------- */
  function analyzeColor() {
    const card = $('#visualCard');
    if (!state.bitmap) { card.hidden = true; return; }
    card.hidden = false;
    const s = Math.min(1, 400 / Math.max(state.w, state.h));
    const w = Math.max(1, Math.round(state.w * s)), h = Math.max(1, Math.round(state.h * s));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(state.bitmap, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256), hl = new Uint32Array(256);
    const buckets = new Map(); const uniq = new Set();
    let sumL = 0, sumL2 = 0, sumS = 0, n = 0, alpha = false;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
      if (a < 255) alpha = true; if (a < 16) continue;
      hr[r]++; hg[g]++; hb[b]++;
      const l = (r * 77 + g * 150 + b * 29) >> 8; hl[l]++; sumL += l; sumL2 += l * l;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b); sumS += mx ? (mx - mn) / mx : 0; n++;
      uniq.add((r << 16) | (g << 8) | b);
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bk = buckets.get(key) || [0, 0, 0, 0]; bk[0] += r; bk[1] += g; bk[2] += b; bk[3]++; buckets.set(key, bk);
    }
    // Paleta dominante (colores distintos entre sí)
    const sorted = [...buckets.values()].sort((a, b) => b[3] - a[3]).map((b) => [b[0] / b[3], b[1] / b[3], b[2] / b[3], b[3]]);
    const pal = [];
    for (const c2 of sorted) {
      if (pal.every((p) => Math.hypot(p[0] - c2[0], p[1] - c2[1], p[2] - c2[2]) > 48)) pal.push(c2);
      if (pal.length === 6) break;
    }
    const tot = pal.reduce((a, p) => a + p[3], 0);
    const hex = (p) => '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    $('#palette').innerHTML = pal.map((p) => {
      const lum = (p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114);
      return `<div style="background:${hex(p)};flex:${Math.max(0.6, p[3] / tot * 6)};color:${lum > 140 ? '#000' : '#fff'}" title="Toca para copiar" data-hex="${hex(p)}">${hex(p)}</div>`;
    }).join('');
    $('#palette').onclick = (e) => { const x = e.target.dataset.hex; if (x) navigator.clipboard?.writeText(x).then(() => toast(x + ' copiado')); };

    // Histograma
    const cv = $('#histo'), hc = cv.getContext('2d'); hc.clearRect(0, 0, cv.width, cv.height);
    const max = Math.max(...[hr, hg, hb].map((a) => Math.max(...a.slice(2, 254)))) || 1;
    hc.globalCompositeOperation = 'multiply';
    [[hr, 'rgba(211,47,47,.45)'], [hg, 'rgba(46,125,50,.45)'], [hb, 'rgba(26,84,144,.45)']].forEach(([a, col]) => {
      hc.fillStyle = col; hc.beginPath(); hc.moveTo(0, cv.height);
      for (let i = 0; i < 256; i++) hc.lineTo(i * 2, cv.height - Math.min(1, Math.sqrt(a[i] / max)) * (cv.height - 6));
      hc.lineTo(cv.width, cv.height); hc.closePath(); hc.fill();
    });
    hc.globalCompositeOperation = 'source-over';

    const mean = sumL / n, sd = Math.sqrt(Math.max(0, sumL2 / n - mean * mean));
    const clipLo = (hl[0] + hl[1] + hl[2]) / n * 100, clipHi = (hl[253] + hl[254] + hl[255]) / n * 100;
    const rows = [
      ['Brillo medio', `${Math.round(mean / 2.55)} %` + (mean < 70 ? ' (oscura)' : mean > 190 ? ' (muy clara)' : '')],
      ['Contraste', `${Math.round(sd)} ` + (sd < 40 ? '(bajo)' : sd > 75 ? '(alto)' : '(normal)')],
      ['Saturación media', `${Math.round(sumS / n * 100)} %`],
      ['Sombras recortadas', clipLo.toFixed(1) + ' %'], ['Luces quemadas', clipHi.toFixed(1) + ' %'],
      ['Colores únicos (muestra)', uniq.size.toLocaleString('es')],
      ['Transparencia', alpha ? 'Sí' : 'No'],
      ['Blanco y negro', sumS / n < 0.03 ? 'Sí' : 'No']
    ];
    $('#colorStats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  }

  /* ---------------- App Android (Capacitor) ---------------- */
  // En la app instalada no existen las descargas del navegador: se guarda el archivo
  // y se abre el menú "Compartir" (Guardar en Galería, Drive, WhatsApp…).
  function isNative() { return !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()); }
  const blobToB64 = (b) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(b); });
  async function saveNative(blob, name) {
    try {
      const { Filesystem, Share } = Capacitor.Plugins;
      const res = await Filesystem.writeFile({ path: name, data: await blobToB64(blob), directory: 'CACHE' });
      await Share.share({ title: name, files: [res.uri], dialogTitle: 'Guardar o compartir' });
    } catch (e) {
      if (!/cancel/i.test(String(e && e.message))) toast('No se pudo guardar el archivo');
    }
  }
  $('#btnDownload').addEventListener('click', (e) => {
    if (!isNative() || !state.outBlob) return;
    e.preventDefault(); saveNative(state.outBlob, $('#btnDownload').download);
  });
  if (isNative()) document.documentElement.classList.add('native');

  /* ---------------- Utilidades ---------------- */
  let tt;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 2200); }

  /* ---------------- PWA ---------------- */
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform())) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  // Sin instalación desde el navegador: la app se instala solo desde Google Play.
  window.addEventListener('beforeinstallprompt', (e) => e.preventDefault());
})();
