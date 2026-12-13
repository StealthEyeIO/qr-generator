// QR Generator — app logic. Static codes only: no server, no tracking,
// no expiry. Every render is decode-verified in the browser before any
// download is offered (PLAN.md §1/§2/§4).
import { buildPayload, contrastRatio, relativeLuminance } from './payloads.js';

const $ = (id) => document.getElementById(id);
const state = {
  type: 'url',
  logo: null,        // { dataUrl }
  verified: false,
  verifyMsg: '',
  payload: '',
  modules: 0,
  version: 0,
  lastPngBlob: null, // verified render at preview resolution
  renderToken: 0
};

// ---- UMD library loading (vendored, no CDN) -------------------------------
async function loadUMD(url, globalName) {
  // The vendored UMD builds assign one distinct global each (QRCodeStyling,
  // jsQR); run them against the real window so every browser constructor
  // they reach for (XMLSerializer, Image, Blob) resolves normally.
  const code = await (await fetch(url)).text();
  const fn = new Function('window', 'document', 'self', 'navigator', code + '\n;return window[' + JSON.stringify(globalName) + '];');
  return fn.call(window, window, window.document, window, window.navigator) || window[globalName];
}
let QRCodeStylingLib = null, jsQRLib = null, qrcodeGenLib = null;
async function loadLibs() {
  if (QRCodeStylingLib) return;
  QRCodeStylingLib = await loadUMD('vendor/qr-code-styling.js', 'QRCodeStyling');
  jsQRLib = await loadUMD('vendor/jsQR.js', 'jsQR');
  // qrcode-generator assigns a global `qrcode`; its UTF-8 addon extends it.
  const w = {};
  const code = await (await fetch('vendor/qrcode-generator.js')).text();
  const code8 = await (await fetch('vendor/qrcode-generator-utf8.js')).text();
  const fn = new Function(code + '\n' + code8 + '\n;return qrcode;');
  qrcodeGenLib = fn.call(w);
  if (qrcodeGenLib && qrcodeGenLib.stringToBytesFuncs) {
    qrcodeGenLib.stringToBytes = qrcodeGenLib.stringToBytesFuncs['UTF-8'];
  }
}

// ---- settings --------------------------------------------------------------
function settings() {
  return {
    type: state.type,
    fg: $('d-fg').value, bg: $('d-bg').value,
    transparent: $('d-transparent').checked,
    grad: $('d-grad').checked, fg2: $('d-fg2').value,
    dots: $('d-dots').value, corner: $('d-corner').value, cornerDot: $('d-cornerdot').value,
    ecc: state.logo ? 'H' : $('d-ecc').value,
    logoSize: parseInt($('logo-size').value, 10) || 40,
    frame: $('d-frame').value, cta: $('d-cta').value
  };
}
function fieldValues() {
  const g = (id) => { const el = $(id); return el ? (el.type === 'checkbox' ? el.checked : el.value) : ''; };
  return {
    url: g('f-url'), text: g('f-text'),
    ssid: g('f-ssid'), security: g('f-security'), password: g('f-password'), hidden: g('f-hidden'),
    vname: g('f-vname'), vorg: g('f-vorg'), vtitle: g('f-vtitle'), vphone: g('f-vphone'),
    vemail: g('f-vemail'), vurl: g('f-vurl'), vaddr: g('f-vaddr'),
    eto: g('f-eto'), esubject: g('f-esubject'), ebody: g('f-ebody'),
    snumber: g('f-snumber'), smessage: g('f-smessage'), pnumber: g('f-pnumber'),
    evtitle: g('f-evtitle'), evstart: g('f-evstart'), evend: g('f-evend'),
    evwhere: g('f-evwhere'), allday: g('f-allday')
  };
}

// ---- module matrix via the fallback encoder (also the version source) -----
function moduleInfo(payload, ecc) {
  const qr = qrcodeGenLib(0, ecc);
  qr.addData(payload, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  return { count, version: (count - 17) / 4 };
}

// ---- render + verify --------------------------------------------------------
function qrOptions(payload, s, sizePx) {
  // Measured on the vendored build: width/height is the TOTAL canvas
  // including the margin, so the canvas is (modules + 2*quiet) * scale.
  const scale = Math.max(1, Math.round(sizePx / (state.modules + 8)));
  const opts = {
    width: (state.modules + 8) * scale, height: (state.modules + 8) * scale,
    margin: 4 * scale,
    data: payload,
    qrOptions: { errorCorrectionLevel: s.ecc, mode: 'Byte' },
    dotsOptions: { color: s.fg, type: s.dots },
    cornersSquareOptions: { color: s.fg, type: s.corner },
    cornersDotOptions: { color: s.fg, type: s.cornerDot },
    backgroundOptions: { color: s.transparent ? 'rgba(0,0,0,0)' : s.bg }
  };
  if (s.grad) {
    opts.dotsOptions.gradient = { type: 'linear', rotation: 0.785,
      colorStops: [{ offset: 0, color: s.fg }, { offset: 1, color: s.fg2 }] };
    delete opts.dotsOptions.color;
  }
  if (state.logo) {
    opts.image = state.logo.dataUrl;
    opts.imageOptions = { hideBackgroundDots: true, imageSize: s.logoSize / 100, margin: Math.max(2, scale) };
  }
  return { opts, scale };
}

async function verify() {
  const token = ++state.renderToken;
  const panel = $('v-status');
  const s = settings();
  const built = buildPayload(state.type, fieldValues());
  // payload preview (Wi-Fi password masked unless shown)
  const prev = $('payload-preview');
  if (built.ok) {
    let shown = built.payload;
    if (state.type === 'wifi' && !$('f-pwshow').checked) {
      shown = shown.replace(/;P:(\\.|[^;])*;/, ';P:••••••;');
    }
    prev.textContent = shown;
    $('payload-error').textContent = '';
  } else {
    prev.textContent = '';
    $('payload-error').textContent = built.error || '';
  }
  $('payload-warnings').innerHTML = (built.warnings || []).map(w => '<p class="warn">' + w + '</p>').join('');
  if (!built.ok) { setVerified(false, 'Fix the content first — ' + (built.error || '')); return; }
  state.payload = built.payload;

  // contrast / inversion guardrails (PLAN §2: >=4:1 enforced, never invert)
  if (!s.transparent) {
    const stops = s.grad ? [s.fg, s.fg2] : [s.fg];
    for (const c of stops) {
      if (relativeLuminance(c) > relativeLuminance(s.bg)) {
        setVerified(false, 'Inverted codes are never offered — the code colour must be darker than the background or scanners cannot read it.');
        return;
      }
    }
    for (const c of stops) {
      const ratio = contrastRatio(c, s.bg);
      if (ratio < 4) {
        setVerified(false, 'Contrast ' + ratio.toFixed(1) + ':1 is below the 4:1 floor — codes in these colours will not scan reliably. Darken the code colour or lighten the background.');
        return;
      }
    }
  } else {
    $('payload-warnings').innerHTML += '<p class="warn">Transparent background: this code must be placed on a light background or it will not scan.</p>';
  }

  try {
    const info = moduleInfo(state.payload, s.ecc);
    state.modules = info.count; state.version = info.version;
  } catch (e) {
    setVerified(false, 'That content is too long for a QR code at this error-correction level — shorten it or lower the error correction.');
    return;
  }

  panel.textContent = 'Rendering and decode-checking…';
  try {
    const { opts } = qrOptions(state.payload, s, 1024);
    const qr = new QRCodeStylingLib(opts);
    const holder = $('qr-preview');
    holder.innerHTML = '';
    qr.append(holder);
    const blob = await qr.getRawData('png');
    if (token !== state.renderToken) return;
    state.lastPngBlob = blob;
    const bmp = await createImageBitmap(blob);
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    if (s.transparent) { cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, cv.width, cv.height); }
    cx.drawImage(bmp, 0, 0);
    bmp.close();
    const img = cx.getImageData(0, 0, cv.width, cv.height);
    const decoded = jsQRLib(img.data, img.width, img.height);
    if (decoded && decoded.data === state.payload) {
      setVerified(true, 'Verified — this design decodes back to exactly your content.');
      $('v-decoded').textContent = decoded.data.length > 220 ? decoded.data.slice(0, 220) + '…' : decoded.data;
    } else {
      setVerified(false, 'This design did not decode back cleanly, so downloads are off. Usual fixes: shrink the logo, darken the code colour, or drop the gradient.');
      $('v-decoded').textContent = decoded ? decoded.data : '(no decode)';
    }
  } catch (e) {
    if (token !== state.renderToken) return;
    setVerified(false, 'The render failed in this browser — ' + (e.message || 'unknown error'));
  }
  updateMeta(s);
}

function updateMeta(s) {
  const m = state.modules;
  $('v-meta').textContent = 'Error correction ' + s.ecc + ' · Version ' + state.version + ' · ' + m + ' × ' + m + ' modules' +
    (state.logo ? ' · Logo on — error correction forced to H' : '');
  const minCm = Math.max(2, m * 0.05);
  $('v-print').textContent = 'Print at least ' + minCm.toFixed(1) + ' cm wide for close-range scanning. Rule of thumb: printed width at least the scan distance ÷ 10 (30 cm away → 3 cm wide; 1 m away → 10 cm).';
}

function setVerified(ok, msg) {
  state.verified = ok;
  state.verifyMsg = msg;
  $('v-status').textContent = (ok ? '✓ ' : '✗ ') + msg;
  $('v-status').className = ok ? 'vok' : 'vbad';
  ['dl-png', 'dl-svg', 'dl-pdf'].forEach(id => { $(id).disabled = !ok; });
}

// ---- exports -----------------------------------------------------------------
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = () => 'qr-' + state.type;

async function exportPNG() {
  const s = settings();
  const nominal = parseInt($('x-size').value, 10);
  const { opts, scale } = qrOptions(state.payload, s, nominal);
  const qr = new QRCodeStylingLib(opts);
  let blob = await qr.getRawData('png');
  if (s.frame !== 'none') blob = await composeFramePNG(blob, s);
  download(blob, slug() + '-' + ((state.modules + 8) * scale) + 'px.png');
}

async function framedSVGString() {
  const s = settings();
  const { opts } = qrOptions(state.payload, s, 1024);
  const qr = new QRCodeStylingLib(opts);
  const blob = await qr.getRawData('svg');
  const text = await blob.text();
  if (s.frame === 'none') return text;
  // Wrap: scale the code into a larger canvas with a border + CTA under it.
  const m = text.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  const w = m ? parseFloat(m[1]) : 1024, h = m ? parseFloat(m[2]) : 1024;
  const pad = Math.round(w * 0.04), band = s.cta ? Math.round(w * 0.11) : 0;
  const W = w + pad * 2, H = h + pad * 2 + band;
  const inner = text.replace(/<\?xml[^>]*>/, '').replace(/<svg[^>]*>/, '').replace(/<\/svg>/, '');
  const cta = s.cta ? '<text x="' + (W / 2) + '" y="' + (pad + h + band * 0.68) + '" font-family="Arial, sans-serif" font-size="' + Math.round(band * 0.52) + '" font-weight="bold" fill="' + s.fg + '" text-anchor="middle">' +
    s.cta.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>' : '';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
    '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + (s.transparent ? 'none' : s.bg) + '"/>' +
    '<rect x="' + (pad / 2) + '" y="' + (pad / 2) + '" width="' + (W - pad) + '" height="' + (H - pad) + '" fill="none" stroke="' + s.fg + '" stroke-width="' + Math.max(2, w * 0.006) + '"/>' +
    '<g transform="translate(' + pad + ',' + pad + ')">' + inner + '</g>' + cta + '</svg>';
}

async function exportSVG() {
  const text = await framedSVGString();
  download(new Blob([text], { type: 'image/svg+xml' }), slug() + '.svg');
}

async function exportPDF() {
  const s = settings();
  const mm = Math.min(500, Math.max(20, parseFloat($('x-pdfmm').value) || 100));
  const svgText = await framedSVGString();
  // jsPDF + svg2pdf ship as bundled UMD builds (their ESM dists carry bare
  // specifiers meant for a bundler); load them through the UMD shim.
  if (!window.jspdf) await loadUMD('vendor/jspdf.umd.min.js', 'jspdf');
  if (!window.svg2pdfLoaded) { await loadUMD('vendor/svg2pdf.umd.min.js', 'svg2pdf'); window.svg2pdfLoaded = true; }
  const { jsPDF } = window.jspdf;
  const ratio = (() => { const m = svgText.match(/width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/); return m ? parseFloat(m[2]) / parseFloat(m[1]) : 1; })();
  const doc = new jsPDF({ unit: 'mm', format: [mm, Math.round(mm * ratio)], orientation: mm * ratio > mm ? 'portrait' : 'landscape' });
  const holder = document.createElement('div');
  holder.style.position = 'absolute'; holder.style.left = '-9999px';
  holder.innerHTML = svgText;
  document.body.appendChild(holder);
  const el = holder.querySelector('svg');
  await doc.svg(el, { x: 0, y: 0, width: mm, height: mm * ratio });
  holder.remove();
  download(doc.output('blob'), slug() + '-' + mm + 'mm.pdf');
  $('v-print').textContent = 'PDF made at exactly ' + mm + ' mm wide — print it at 100% scale (no "fit to page"). ' + $('v-print').textContent;
}

// Draw the chosen frame + CTA around a code PNG blob (canvas compose).
async function composeFramePNG(codeBlob, s) {
  const bmp = await createImageBitmap(codeBlob);
  const W0 = bmp.width, H0 = bmp.height;
  const pad = Math.round(W0 * 0.045);
  const band = s.cta ? Math.round(W0 * 0.12) : Math.round(W0 * 0.03);
  const cv = document.createElement('canvas');
  cv.width = W0 + pad * 2; cv.height = H0 + pad * 2 + band;
  const cx = cv.getContext('2d');
  cx.fillStyle = s.transparent ? '#ffffff' : s.bg;
  cx.fillRect(0, 0, cv.width, cv.height);
  cx.drawImage(bmp, pad, pad);
  bmp.close();
  cx.strokeStyle = s.fg; cx.fillStyle = s.fg;
  const lw = Math.max(3, W0 * 0.008);
  if (s.frame === 'border' || s.frame === 'banner' || s.frame === 'topbar') {
    cx.lineWidth = lw; cx.strokeRect(pad / 2, pad / 2, cv.width - pad, cv.height - pad);
  } else if (s.frame === 'rounded') {
    cx.lineWidth = lw;
    cx.beginPath(); cx.roundRect(pad / 2, pad / 2, cv.width - pad, cv.height - pad, W0 * 0.04); cx.stroke();
  } else if (s.frame === 'double') {
    cx.lineWidth = lw; cx.strokeRect(pad / 2, pad / 2, cv.width - pad, cv.height - pad);
    cx.lineWidth = Math.max(2, lw / 2); const o = pad * 0.28;
    cx.strokeRect(o, o, cv.width - o * 2, cv.height - o * 2);
  } else if (s.frame === 'corners') {
    cx.lineWidth = lw * 1.4;
    const L = W0 * 0.09, m2 = pad * 0.35;
    const corners = [[m2, m2, 1, 1], [cv.width - m2, m2, -1, 1], [m2, cv.height - m2, 1, -1], [cv.width - m2, cv.height - m2, -1, -1]];
    corners.forEach(([x, y, dx, dy]) => { cx.beginPath(); cx.moveTo(x + L * dx, y); cx.lineTo(x, y); cx.lineTo(x, y + L * dy); cx.stroke(); });
  }
  if (s.frame === 'banner') {
    cx.fillRect(pad / 2, cv.height - pad / 2 - band, cv.width - pad, band);
    cx.fillStyle = s.transparent ? '#111111' : s.bg;
  }
  if (s.frame === 'topbar') {
    cx.fillRect(pad / 2, pad / 2, cv.width - pad, band);
    cx.fillStyle = s.transparent ? '#111111' : s.bg;
    if (s.cta) {
      cx.font = 'bold ' + Math.round(band * 0.5) + 'px Arial, sans-serif';
      cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(s.cta, cv.width / 2, pad / 2 + band / 2);
    }
  } else if (s.cta) {
    cx.font = 'bold ' + Math.round(band * 0.45) + 'px Arial, sans-serif';
    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    cx.fillText(s.cta, cv.width / 2, cv.height - band / 2 - pad * 0.1);
  }
  return new Promise(r => cv.toBlob(r, 'image/png'));
}

// ---- saved designs (this browser only) ---------------------------------------
const SAVE_KEY = 'se-qr-designs';
function saves() { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); } catch (e) { return {}; } }
function renderSaves() {
  const all = saves();
  $('save-list').innerHTML = Object.keys(all).map(n =>
    '<li>' + n.replace(/</g, '&lt;') + ' <button type="button" data-load="' + n.replace(/"/g, '&quot;') + '">LOAD</button> ' +
    '<button type="button" data-del="' + n.replace(/"/g, '&quot;') + '">DELETE</button></li>').join('') ||
    '<li class="fine">No saved designs yet. Designs save in this browser only — there is no account and nothing leaves your device.</li>';
  $('save-list').querySelectorAll('[data-load]').forEach(b => b.addEventListener('click', () => loadDesign(b.dataset.load)));
  $('save-list').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    const all2 = saves(); delete all2[b.dataset.del];
    localStorage.setItem(SAVE_KEY, JSON.stringify(all2)); renderSaves();
  }));
}
function saveDesign() {
  const name = ($('save-name').value || '').trim();
  if (!name) { $('save-name').focus(); return; }
  const all = saves();
  all[name] = { type: state.type, fields: fieldValues(), design: settings() };
  localStorage.setItem(SAVE_KEY, JSON.stringify(all));
  renderSaves();
}
function loadDesign(name) {
  const d = saves()[name];
  if (!d) return;
  setType(d.type);
  Object.entries(d.fields || {}).forEach(([k, v]) => {
    const map = { url: 'f-url', text: 'f-text', ssid: 'f-ssid', security: 'f-security', password: 'f-password', hidden: 'f-hidden',
      vname: 'f-vname', vorg: 'f-vorg', vtitle: 'f-vtitle', vphone: 'f-vphone', vemail: 'f-vemail', vurl: 'f-vurl', vaddr: 'f-vaddr',
      eto: 'f-eto', esubject: 'f-esubject', ebody: 'f-ebody', snumber: 'f-snumber', smessage: 'f-smessage', pnumber: 'f-pnumber',
      evtitle: 'f-evtitle', evstart: 'f-evstart', evend: 'f-evend', evwhere: 'f-evwhere', allday: 'f-allday' };
    const el = $(map[k]); if (!el) return;
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
  });
  const s = d.design || {};
  const set = (id, v) => { if (v !== undefined) $(id).value = v; };
  set('d-fg', s.fg); set('d-bg', s.bg); set('d-fg2', s.fg2); set('d-dots', s.dots);
  set('d-corner', s.corner); set('d-cornerdot', s.cornerDot); set('d-ecc', s.ecc);
  set('d-frame', s.frame); set('d-cta', s.cta);
  $('d-transparent').checked = !!s.transparent; $('d-grad').checked = !!s.grad;
  $('fg2-row').style.display = s.grad ? '' : 'none';
  scheduleVerify();
}

// ---- wiring -------------------------------------------------------------------
let timer = null;
function scheduleVerify() { clearTimeout(timer); timer = setTimeout(verify, 350); }

function setType(t) {
  state.type = t;
  document.querySelectorAll('.qr-type').forEach(b => b.classList.toggle('on', b.dataset.type === t));
  document.querySelectorAll('.type-fields').forEach(g => { g.style.display = g.id === 'fields-' + t ? '' : 'none'; });
  scheduleVerify();
}

async function init() {
  await loadLibs();
  document.querySelectorAll('.qr-type').forEach(b => b.addEventListener('click', () => setType(b.dataset.type)));
  document.querySelectorAll('input, select, textarea').forEach(el => {
    el.addEventListener('input', scheduleVerify);
    el.addEventListener('change', scheduleVerify);
  });
  $('d-grad').addEventListener('change', () => { $('fg2-row').style.display = $('d-grad').checked ? '' : 'none'; });
  $('f-pwshow').addEventListener('change', scheduleVerify);
  $('logo-input').addEventListener('change', () => {
    const f = $('logo-input').files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      state.logo = { dataUrl: rd.result };
      $('logo-controls').style.display = '';
      $('ecc-note').textContent = 'A logo is on, so error correction is forced to H (the strongest) — the code gets denser to stay readable.';
      $('d-ecc').disabled = true;
      scheduleVerify();
    };
    rd.readAsDataURL(f);
  });
  $('logo-remove').addEventListener('click', () => {
    state.logo = null; $('logo-input').value = '';
    $('logo-controls').style.display = 'none';
    $('ecc-note').textContent = '';
    $('d-ecc').disabled = false;
    scheduleVerify();
  });
  $('logo-size').addEventListener('input', () => {
    const w = parseInt($('logo-size').value, 10);
    $('logo-size-val').textContent = w + '% wide · about ' + Math.round(w * w / 100) + '% of the code area (cap 25%)';
    scheduleVerify();
  });
  $('dl-png').addEventListener('click', exportPNG);
  $('dl-svg').addEventListener('click', exportSVG);
  $('dl-pdf').addEventListener('click', exportPDF);
  $('btn-save').addEventListener('click', saveDesign);
  renderSaves();
  const cfg = window.SE_QR_CONFIG || {};
  if (cfg.type) setType(cfg.type); else scheduleVerify();
  window.SE_QR_STATE = state;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
document.addEventListener('DOMContentLoaded', init);
