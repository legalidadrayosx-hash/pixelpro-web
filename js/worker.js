/* FotoRayosX · Procesado de píxeles en segundo plano (Web Worker) */
'use strict';

function post(type, extra) { self.postMessage(Object.assign({ type }, extra || {})); }

/* Reducción de ruido que respeta bordes: promedia solo vecinos parecidos */
function denoise(d, w, h, T) {
  const src = new Uint8ClampedArray(d);
  const row = w * 4;
  for (let y = 1; y < h - 1; y++) {
    if ((y & 63) === 0) post('progress', { stage: 'denoise', p: y / h });
    for (let x = 1; x < w - 1; x++) {
      const i = y * row + x * 4;
      for (let c = 0; c < 3; c++) {
        const v = src[i + c];
        let sum = v * 4, wsum = 4;
        const n = [i - row - 4, i - row, i - row + 4, i - 4, i + 4, i + row - 4, i + row, i + row + 4];
        for (let k = 0; k < 8; k++) {
          const nv = src[n[k] + c];
          const diff = nv > v ? nv - v : v - nv;
          if (diff < T) { const wt = (k & 1) ? 2 : 1; sum += nv * wt; wsum += wt; }
        }
        d[i + c] = sum / wsum;
      }
    }
  }
}

/* Auto color y contraste: estira cada canal entre los percentiles 0,4 % y 99,6 % */
function autocolor(d) {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; n++; }
  if (!n) return;
  const luts = hist.map((hc) => {
    let lo = 0, hi = 255, acc = 0; const cut = n * 0.004;
    for (; lo < 255; lo++) { acc += hc[lo]; if (acc > cut) break; }
    acc = 0;
    for (; hi > 0; hi--) { acc += hc[hi]; if (acc > cut) break; }
    // Limita la corrección para no exagerar
    lo = Math.min(lo, 40); hi = Math.max(hi, 215);
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = ((v - lo) * 255) / Math.max(1, hi - lo);
    return lut;
  });
  for (let i = 0; i < d.length; i += 4) {
    let r = luts[0][d[i]], g = luts[1][d[i + 1]], b = luts[2][d[i + 2]];
    // ligero aumento de viveza
    const l = (r * 77 + g * 150 + b * 29) >> 8;
    d[i] = l + (r - l) * 1.08; d[i + 1] = l + (g - l) * 1.08; d[i + 2] = l + (b - l) * 1.08;
  }
}

/* Desenfoque de caja separable sobre un canal (Float32) */
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const div = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w; let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = acc / div;
      acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / div;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/* Máscara de enfoque sobre la luminancia (evita halos de color) con umbral anti-ruido */
function sharpen(d, w, h, amount, radius) {
  if (amount <= 0) return;
  const N = w * h; const Y = new Float32Array(N);
  for (let i = 0, j = 0; j < N; i += 4, j++) Y[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  post('progress', { stage: 'sharpen', p: 0.2 });
  let bl = boxBlur(Y, w, h, radius);
  post('progress', { stage: 'sharpen', p: 0.5 });
  bl = boxBlur(bl, w, h, radius); // dos pasadas ≈ gaussiano
  post('progress', { stage: 'sharpen', p: 0.8 });
  const thr = 1.5;
  for (let i = 0, j = 0; j < N; i += 4, j++) {
    let det = Y[j] - bl[j];
    if (det > -thr && det < thr) continue;
    // suaviza la ganancia en detalles muy fuertes para evitar halos
    det = det * amount / (1 + Math.abs(det) / 64);
    d[i] += det; d[i + 1] += det; d[i + 2] += det;
  }
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    const d = new Uint8ClampedArray(m.buffer);
    if (m.type === 'pre') {
      if (m.denoise) denoise(d, m.w, m.h, 14);
      if (m.autocolor) autocolor(d);
    } else if (m.type === 'sharpen') {
      sharpen(d, m.w, m.h, m.amount, m.radius);
    }
    self.postMessage({ type: 'done', buffer: d.buffer }, [d.buffer]);
  } catch (err) {
    post('error', { message: String(err && err.message || err) });
  }
};
