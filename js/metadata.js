/* FotoRayosX · Lectura de metadatos
 * - exifr: EXIF, TIFF, GPS, IPTC, XMP, ICC, JFIF, PNG IHDR
 * - Análisis binario propio: segmentos JPEG, calidad JPEG estimada, chunks PNG/WebP, GIF, firma real del archivo
 */
(function (global) {
  'use strict';

  const fmtBytes = (n) => {
    if (n == null) return '';
    const u = ['B', 'KB', 'MB', 'GB']; let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i ? v.toFixed(v < 10 ? 2 : 1) : v) + ' ' + u[i];
  };
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  /* ---------- Firma (magic bytes) ---------- */
  function detectFormat(b) {
    const s = (o, str) => [...str].every((c, i) => b[o + i] === c.charCodeAt(0));
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'JPEG';
    if (b[0] === 0x89 && s(1, 'PNG')) return 'PNG';
    if (s(0, 'GIF8')) return 'GIF';
    if (s(0, 'RIFF') && s(8, 'WEBP')) return 'WebP';
    if (s(0, 'BM')) return 'BMP';
    if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2A) || (b[0] === 0x4D && b[1] === 0x4D && b[3] === 0x2A)) return 'TIFF (o RAW basado en TIFF)';
    if (s(4, 'ftyp')) {
      const brand = String.fromCharCode(...b.slice(8, 12));
      if (/avif|avis/.test(brand)) return 'AVIF';
      if (/hei|mif1|msf1|hevc/.test(brand)) return 'HEIC/HEIF';
      return 'ISO BMFF (' + brand + ')';
    }
    if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return 'ICO';
    if (s(0, '<?xml') || s(0, '<svg')) return 'SVG';
    return 'Desconocido';
  }

  /* ---------- JPEG ---------- */
  const MARKERS = {
    0xC0: 'SOF0 · Baseline', 0xC1: 'SOF1 · Secuencial extendido', 0xC2: 'SOF2 · Progresivo', 0xC3: 'SOF3 · Sin pérdida',
    0xC4: 'DHT · Tablas Huffman', 0xDB: 'DQT · Tablas de cuantización', 0xDD: 'DRI · Intervalo de reinicio', 0xDA: 'SOS · Inicio de datos',
    0xFE: 'COM · Comentario', 0xE0: 'APP0', 0xE1: 'APP1', 0xE2: 'APP2', 0xE3: 'APP3', 0xE4: 'APP4', 0xE5: 'APP5', 0xE6: 'APP6',
    0xE7: 'APP7', 0xE8: 'APP8', 0xE9: 'APP9', 0xEA: 'APP10', 0xEB: 'APP11', 0xEC: 'APP12', 0xED: 'APP13', 0xEE: 'APP14', 0xEF: 'APP15'
  };
  // Tabla estándar IJG de luminancia (orden zigzag no importa para la suma)
  const STD_LUMA = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
  const STD_SUM = STD_LUMA.reduce((a, b) => a + b, 0);

  function analyzeJPEG(b) {
    const out = { segments: [], comments: [], appIds: [] };
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 2;
    while (p < b.length - 4) {
      if (b[p] !== 0xFF) { p++; continue; }
      const m = b[p + 1];
      if (m === 0xFF) { p++; continue; }
      if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01) { p += 2; continue; }
      if (m === 0xD9) break;
      const len = dv.getUint16(p + 2);
      const d = p + 4;
      const name = MARKERS[m] || ('0x' + m.toString(16).toUpperCase());
      let id = '';
      if (m >= 0xE0 && m <= 0xEF) {
        let e = d; while (e < d + 40 && b[e] !== 0) e++;
        id = String.fromCharCode(...b.slice(d, e)).replace(/[^\x20-\x7E]/g, '').slice(0, 30);
        if (id) out.appIds.push(id);
        if (m === 0xEB && /JP|jumb|c2pa/i.test(String.fromCharCode(...b.slice(d, Math.min(d + 64, b.length))))) out.c2pa = true;
        if (m === 0xEE && id.startsWith('Adobe')) out.adobe = true;
      }
      out.segments.push(name + (id ? ' (' + id + ')' : '') + ' · ' + fmtBytes(len));
      if (m === 0xFE) out.comments.push(new TextDecoder().decode(b.slice(d, d + len - 2)).replace(/\0+$/, ''));
      if (m === 0xDB) {
        let q = d; const end = p + 2 + len;
        while (q < end) {
          const pq = b[q] >> 4, tq = b[q] & 15; q++;
          const vals = []; for (let i = 0; i < 64; i++) { vals.push(pq ? dv.getUint16(q + i * 2) : b[q + i]); }
          q += pq ? 128 : 64;
          if (tq === 0 && out.quality == null) {
            const sum = vals.reduce((a, c) => a + c, 0);
            const scale = (sum * 100) / STD_SUM; // %
            let qual = scale <= 100 ? Math.round((200 - scale) / 2) : Math.round(5000 / scale);
            out.quality = Math.max(1, Math.min(100, qual));
          }
        }
      }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        out.sof = name;
        out.precision = b[d];
        out.height = dv.getUint16(d + 1);
        out.width = dv.getUint16(d + 3);
        out.components = b[d + 5];
        out.progressive = m === 0xC2 || m === 0xC6 || m === 0xCA;
        if (out.components === 3) {
          const h0 = b[d + 7] >> 4, v0 = b[d + 7] & 15, h1 = b[d + 10] >> 4, v1 = b[d + 10] & 15;
          const map = { '1x1': '4:4:4', '2x1': '4:2:2', '1x2': '4:4:0', '2x2': '4:2:0', '4x1': '4:1:1' };
          out.subsampling = map[(h0 / h1) + 'x' + (v0 / v1)] || `${h0}x${v0}/${h1}x${v1}`;
        }
      }
      if (m === 0xDA) break;
      p += 2 + len;
    }
    // ¿Hay datos después del final de la imagen? (p. ej. fotos con vídeo "Motion Photo")
    for (let i = b.length - 2; i > b.length / 2; i--) {
      if (b[i] === 0xFF && b[i + 1] === 0xD9) { const extra = b.length - (i + 2); if (extra > 1024) out.trailing = extra; break; }
    }
    return out;
  }

  /* ---------- PNG ---------- */
  function analyzePNG(b) {
    const out = { chunks: [], text: {} };
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 8; const counts = {};
    const td = new TextDecoder('latin1'), tu = new TextDecoder('utf-8');
    while (p + 8 <= b.length) {
      const len = dv.getUint32(p); const type = String.fromCharCode(...b.slice(p + 4, p + 8));
      const d = p + 8;
      counts[type] = (counts[type] || 0) + 1;
      if (type === 'IHDR') {
        out.width = dv.getUint32(d); out.height = dv.getUint32(d + 4); out.bitDepth = b[d + 8];
        out.colorType = ['Escala de grises', '', 'RGB', 'Paleta indexada', 'Grises + alfa', '', 'RGBA'][b[d + 9]] || b[d + 9];
        out.interlace = b[d + 12] ? 'Adam7 (entrelazado)' : 'No';
      } else if (type === 'pHYs') {
        const ppx = dv.getUint32(d), ppy = dv.getUint32(d + 4), unit = b[d + 8];
        if (unit === 1) out.dpi = Math.round(ppx * 0.0254) + ' × ' + Math.round(ppy * 0.0254) + ' ppp';
      } else if (type === 'acTL') {
        out.animated = true; out.frames = dv.getUint32(d);
      } else if (type === 'gAMA') {
        out.gamma = (dv.getUint32(d) / 100000).toFixed(5);
      } else if (type === 'sRGB') {
        out.srgb = ['Perceptual', 'Colorimétrico relativo', 'Saturación', 'Colorimétrico absoluto'][b[d]];
      } else if (type === 'iCCP') {
        let e = d; while (b[e] !== 0 && e < d + 80) e++; out.iccName = td.decode(b.slice(d, e));
      } else if (type === 'tIME') {
        out.modified = `${dv.getUint16(d)}-${String(b[d + 2]).padStart(2, '0')}-${String(b[d + 3]).padStart(2, '0')} ${String(b[d + 4]).padStart(2, '0')}:${String(b[d + 5]).padStart(2, '0')}:${String(b[d + 6]).padStart(2, '0')} UTC`;
      } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
        const raw = b.slice(d, d + len); let z = raw.indexOf(0);
        const key = td.decode(raw.slice(0, z));
        let val = '';
        if (type === 'tEXt') val = td.decode(raw.slice(z + 1));
        else if (type === 'iTXt') {
          const comp = raw[z + 1]; let q = z + 3; let z2 = raw.indexOf(0, q); q = z2 + 1; z2 = raw.indexOf(0, q); q = z2 + 1;
          val = comp ? '[texto comprimido]' : tu.decode(raw.slice(q));
        } else val = '[texto comprimido]';
        out.text[key] = val.length > 4000 ? val.slice(0, 4000) + '…' : val;
      } else if (type === 'caBX') {
        out.c2pa = true;
      }
      if (type === 'IEND') break;
      p += 12 + len;
    }
    out.chunks = Object.entries(counts).map(([k, v]) => v > 1 ? `${k} ×${v}` : k);
    return out;
  }

  /* ---------- WebP ---------- */
  function analyzeWebP(b) {
    const out = { chunks: [] };
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 12; let frames = 0;
    while (p + 8 <= b.length) {
      const type = String.fromCharCode(...b.slice(p, p + 4)); const len = dv.getUint32(p + 4, true);
      out.chunks.push(type.trim());
      if (type === 'VP8 ') out.compression = 'Con pérdida (VP8)';
      if (type === 'VP8L') out.compression = 'Sin pérdida (VP8L)';
      if (type === 'VP8X') { const f = b[p + 8]; out.hasAlpha = !!(f & 16); out.animated = !!(f & 2); out.hasExif = !!(f & 8); out.hasXmp = !!(f & 4); out.hasIcc = !!(f & 32); }
      if (type === 'ANMF') frames++;
      p += 8 + len + (len & 1);
    }
    if (frames) out.frames = frames;
    return out;
  }

  /* ---------- GIF ---------- */
  function analyzeGIF(b) {
    const out = { version: String.fromCharCode(...b.slice(0, 6)) };
    let frames = 0, comments = [], loop = null;
    for (let i = 13; i < b.length - 1; i++) {
      if (b[i] === 0x21 && b[i + 1] === 0xF9) frames++;
      if (b[i] === 0x21 && b[i + 1] === 0xFE) {
        let q = i + 2, s = ''; while (b[q] && q < b.length) { s += new TextDecoder('latin1').decode(b.slice(q + 1, q + 1 + b[q])); q += b[q] + 1; }
        comments.push(s);
      }
      if (b[i] === 0x21 && b[i + 1] === 0xFF && String.fromCharCode(...b.slice(i + 3, i + 14)) === 'NETSCAPE2.0') loop = b[i + 16] | (b[i + 17] << 8);
    }
    out.frames = Math.max(frames, 1); out.animated = frames > 1; out.comments = comments;
    if (loop != null) out.loop = loop === 0 ? 'Infinito' : loop + ' veces';
    return out;
  }

  /* ---------- Utilidades de valores ---------- */
  function fmtValue(v) {
    if (v == null) return '';
    if (v instanceof Date) return isNaN(v) ? '' : v.toLocaleString('es');
    if (ArrayBuffer.isView(v)) return (v.length <= 8 && !(v instanceof DataView)) ? Array.from(v).join(', ') : `[datos binarios · ${fmtBytes(v.byteLength)}]`;
    if (Array.isArray(v)) return v.length > 24 ? `[${v.length} valores]` : v.map(fmtValue).join(', ');
    if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${fmtValue(x)}`).join(' · ');
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toFixed(6));
    return String(v);
  }

  function flatten(obj, prefix = '', out = {}) {
    for (const [k, v] of Object.entries(obj || {})) {
      const key = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !ArrayBuffer.isView(v) && Object.keys(v).length < 40 && prefix.split('.').length < 3) flatten(v, key, out);
      else out[key] = v;
    }
    return out;
  }

  const SEGMENT_NAMES = {
    ifd0: 'EXIF · Imagen principal (IFD0)', exif: 'EXIF · Captura', gps: 'GPS', interop: 'Interoperabilidad', ifd1: 'EXIF · Miniatura (IFD1)',
    iptc: 'IPTC (prensa / autoría)', xmp: 'XMP (Adobe / edición)', icc: 'Perfil de color ICC', jfif: 'JFIF', ihdr: 'PNG · Cabecera', makerNote: 'Datos del fabricante'
  };

  async function sha256(buf) {
    if (!global.crypto || !crypto.subtle) return null;
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- Lectura principal ---------- */
  async function read(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const res = { file: {}, structure: {}, exif: {}, gps: null, thumbUrl: null, groups: {} };

    res.file = {
      name: file.name, size: file.size, sizeText: fmtBytes(file.size), mime: file.type || 'desconocido',
      ext: (file.name.split('.').pop() || '').toLowerCase(), lastModified: file.lastModified ? new Date(file.lastModified) : null,
      format: detectFormat(bytes)
    };
    res.file.sha256 = await sha256(buf).catch(() => null);

    try {
      if (res.file.format === 'JPEG') res.structure = analyzeJPEG(bytes);
      else if (res.file.format === 'PNG') res.structure = analyzePNG(bytes);
      else if (res.file.format === 'WebP') res.structure = analyzeWebP(bytes);
      else if (res.file.format === 'GIF') res.structure = analyzeGIF(bytes);
    } catch (e) { console.warn('Estructura', e); }

    if (global.exifr) {
      const opts = {
        tiff: true, ifd0: true, ifd1: true, exif: true, gps: true, interop: true, iptc: true, xmp: true, icc: true, jfif: true, ihdr: true,
        makerNote: false, userComment: true, mergeOutput: false, translateKeys: true, translateValues: true, reviveValues: true, multiSegment: true, sanitize: true
      };
      try { res.exif = (await exifr.parse(buf, opts)) || {}; } catch (e) { console.warn('exifr', e); res.exif = {}; }
      try { res.gps = await exifr.gps(buf); } catch (e) { res.gps = null; }
      try { res.thumbUrl = await exifr.thumbnailUrl(buf); } catch (e) { res.thumbUrl = null; }
    }

    // Grupos para la tabla completa
    const g = {};
    g['Archivo'] = {
      'Nombre': res.file.name, 'Tamaño': `${res.file.sizeText} (${res.file.size.toLocaleString('es')} bytes)`, 'Tipo MIME declarado': res.file.mime,
      'Formato real (firma binaria)': res.file.format, 'Extensión': res.file.ext,
      'Última modificación (sistema)': res.file.lastModified, 'Huella SHA-256': res.file.sha256 || 'No disponible (requiere HTTPS)'
    };
    const st = res.structure; const s = {};
    if (res.file.format === 'JPEG') {
      Object.assign(s, {
        'Codificación': st.sof, 'Progresivo': st.progressive ? 'Sí' : 'No', 'Bits por canal': st.precision, 'Componentes de color': st.components,
        'Submuestreo de croma': st.subsampling, 'Calidad JPEG estimada': st.quality != null ? st.quality + ' / 100' : '',
        'Identificadores APP': [...new Set(st.appIds)].join(', '), 'Comentarios': st.comments.join(' | '),
        'Credenciales de contenido (C2PA)': st.c2pa ? 'Presentes' : '', 'Datos extra tras la imagen': st.trailing ? fmtBytes(st.trailing) + ' (posible vídeo/foto en movimiento)' : '',
        'Segmentos': st.segments.join('\n')
      });
    } else if (res.file.format === 'PNG') {
      Object.assign(s, {
        'Profundidad de bits': st.bitDepth, 'Tipo de color': st.colorType, 'Entrelazado': st.interlace, 'Resolución física': st.dpi,
        'Gamma': st.gamma, 'Intención sRGB': st.srgb, 'Perfil ICC': st.iccName, 'Fecha interna (tIME)': st.modified,
        'Animado (APNG)': st.animated ? `Sí · ${st.frames} fotogramas` : 'No', 'Credenciales de contenido (C2PA)': st.c2pa ? 'Presentes' : '', 'Bloques (chunks)': st.chunks.join(', ')
      });
      for (const [k, v] of Object.entries(st.text || {})) s['Texto · ' + k] = v;
    } else if (res.file.format === 'WebP') {
      Object.assign(s, { 'Compresión': st.compression, 'Transparencia': st.hasAlpha ? 'Sí' : 'No', 'Animado': st.animated ? `Sí${st.frames ? ' · ' + st.frames + ' fotogramas' : ''}` : 'No', 'Bloques': st.chunks.join(', ') });
    } else if (res.file.format === 'GIF') {
      Object.assign(s, { 'Versión': st.version, 'Fotogramas': st.frames, 'Animado': st.animated ? 'Sí' : 'No', 'Repeticiones': st.loop, 'Comentarios': (st.comments || []).join(' | ') });
    }
    g['Estructura del archivo'] = s;

    for (const [seg, data] of Object.entries(res.exif || {})) {
      if (!data || typeof data !== 'object') continue;
      const name = SEGMENT_NAMES[seg] || seg.toUpperCase();
      g[name] = flatten(data);
    }
    if (res.gps && res.gps.latitude != null) {
      g['GPS'] = Object.assign({ 'Latitud (decimal)': res.gps.latitude, 'Longitud (decimal)': res.gps.longitude }, g['GPS'] || {});
    }
    // Limpia vacíos
    for (const k of Object.keys(g)) {
      for (const [kk, vv] of Object.entries(g[k])) if (vv === '' || vv == null || (Array.isArray(vv) && !vv.length)) delete g[k][kk];
      if (!Object.keys(g[k]).length) delete g[k];
    }
    res.groups = g;
    return res;
  }

  /* Busca una clave en cualquier segmento */
  function pick(res, ...keys) {
    for (const k of keys) for (const seg of Object.values(res.exif || {})) {
      if (seg && typeof seg === 'object' && seg[k] != null && seg[k] !== '') return seg[k];
    }
    return null;
  }

  global.PixelMeta = { read, pick, fmtValue, fmtBytes, gcd };
})(window);
