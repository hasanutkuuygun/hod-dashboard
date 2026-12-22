'use strict';
const STAGES = [
  ['Hazırlık', /not started|planned|hazırl|prep|draft|under review|incelem/i],
  ['ITT hazırlanıyor', /itt|tender doc|package prep/i],
  ['RFQ gönderildi', /rfq (issued|sent)|issued|tender (open|issued)/i],
  ['Klarifikasyon', /clarif|klarif|q&a|query/i],
  ['Teklifler alındı', /offers? (received|in)|bids? (received|in)|closed/i],
  ['Teknik değerlendirme', /tech.*eval|tbe|teknik/i],
  ['Ticari değerlendirme', /comm.*eval|cbe|ticari|negotiat|müzakere/i],
  ['Öneri / onay', /recommend|award|approv|onay/i],
  ['Sipariş (PO)', /\bpo\b|purchase order|order placed|sipariş|contract signed/i],
];
const KEY_STORE = 'hod-key';
const USER_STORE = 'hod-user';
// Giriş takibi: Google Apps Script web app adresi (boşsa kayıt gönderilmez)
const LOG_URL = 'https://script.google.com/macros/s/AKfycbyCyx_YMiUZ9yIETD49A5YXShA1wL59954CKGsacQwEwsJdF41rv4mXRkgPJhShP_Bv/exec';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const today = () => { const d = new Date(); d.setHours(0,0,0,0); return d; };
const day = s => s ? new Date(s + 'T00:00:00') : null;
const fmt = s => s ? day(s).toLocaleDateString('tr-TR', {day:'2-digit', month:'short', year:'numeric'}) : '—';
const daysTo = s => Math.round((day(s) - today()) / 864e5);
// Teklif geldi ama doküman eksik: Offer Status "Offer received – incomplete"; son tarih notlardaki "by GG.AA.YYYY"
const isIncomplete = r => /incomplete|eksik/i.test(r.offer_status || '');
const docDue = r => { const m = /by (\d{2})\.(\d{2})\.(\d{4})/i.exec(r.notes || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

function stateOf(r) {
  if (r.offer_date) return 'offer';
  const b = r.bid_intent || '';
  if (/no\b|declin|regret|katılmıyor/i.test(b)) return 'no';
  if (/yes|will bid|confirm|katılacak/i.test(b)) return 'yes';
  return 'pend';
}
const STATE_TR = {offer:'Teklif geldi', yes:'Katılacak', pend:'Bekleniyor', no:'Katılmıyor'};
function stageOf(status) {
  let idx = -1;
  STAGES.forEach(([, re], i) => { if (re.test(status || '')) idx = i; });
  return idx;
}

// --- şifre çözme -----------------------------------------------------------
let ENC = null;
async function loadEnc() {
  const r = await fetch('data/data.enc.json', {cache: 'no-store'});
  if (!r.ok) throw new Error('Veri dosyası alınamadı (' + r.status + ')');
  ENC = await r.json();
}
async function deriveKey(pw) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:b64(ENC.salt), iterations:ENC.iter}, base, 256);
  return new Uint8Array(bits);
}
async function decrypt(raw) {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({name:'AES-GCM', iv:b64(ENC.iv)}, key, b64(ENC.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
const toHex = u => Array.from(u, x => x.toString(16).padStart(2,'0')).join('');
const fromHex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x,16)));

async function start() {
  try { await loadEnc(); } catch (e) { showLock(e.message); return; }
  const saved = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE);
  if (saved) {
    try { const s = JSON.parse(saved); if (s.salt === ENC.salt) {
      const data = await decrypt(fromHex(s.k));
      if (getUser()) { render(data); return; }
      PENDING = data; showLock('', true); return;   // eski kurulum: sadece isim sor
    } } catch {}
    localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE);
  }
  showLock();
}
let PENDING = null;
function showLock(msg, nameOnly) {
  $('#app').hidden = true; $('#lock').hidden = false; $('#err').textContent = msg || '';
  $('#pw').hidden = !!nameOnly; $('#pw').required = !nameOnly; $('#remember').parentElement.hidden = !!nameOnly;
  if (nameOnly) $('#lockMsg').textContent = 'Devam etmek için adını yaz.';
  $('#who').value = getUser();
}
$('#unlock').addEventListener('submit', async e => {
  e.preventDefault(); $('#err').textContent = '';
  const who = $('#who').value.trim().replace(/\s+/g, ' ');
  if (who.length < 2) { $('#err').textContent = 'Adını yaz.'; return; }
  if (PENDING) { setUser(who); const d = PENDING; PENDING = null; render(d); return; }
  try {
    if (!ENC) await loadEnc();
    const raw = await deriveKey($('#pw').value);
    const data = await decrypt(raw);
    const store = $('#remember').checked ? localStorage : sessionStorage;
    store.setItem(KEY_STORE, JSON.stringify({salt: ENC.salt, k: toHex(raw)}));
    setUser(who); $('#pw').value = ''; render(data);
  } catch { $('#err').textContent = 'Şifre hatalı.'; }
});
$('#logout').addEventListener('click', () => { track('logout'); clearInterval(PING); SESSION = null; sessionStorage.removeItem(SES_STORE); localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE); localStorage.removeItem(USER_STORE); location.reload(); });

// --- giriş takibi ------------------------------------------------------------
// Uygulama ön plandayken bir "oturum" sayılır: açılış (open), dakikada bir nabız (ping),
// arka plana geçiş / kapanış (close). Sheet tarafı oturum süresini bunlardan hesaplar.
function getUser() { return localStorage.getItem(USER_STORE) || ''; }
function setUser(u) { localStorage.setItem(USER_STORE, u); }
let SESSION = null, PING = null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function device() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Diğer';
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'uygulama' : 'tarayıcı';
  return os + ' · ' + app;
}
function track(event) {
  if (!LOG_URL || !SESSION || !getUser()) return;
  const body = JSON.stringify({session: SESSION, user: getUser(), event, ts: new Date().toISOString(), device: device()});
  try {
    if (!navigator.sendBeacon || !navigator.sendBeacon(LOG_URL, body))
      fetch(LOG_URL, {method: 'POST', mode: 'no-cors', keepalive: true, body});
  } catch {}
}
// Sayfa yenilenince (güncelleme, açılışta çift yükleme) ya da 60 sn içinde geri dönülünce
// aynı oturum devam eder; böylece Sheet'te boş, kısa oturum satırları birikmez.
const SES_STORE = 'hod-session', RESUME_MS = 60e3;
function sessionStart() {
  if (SESSION) return;
  let prev = null;
  try { prev = JSON.parse(sessionStorage.getItem(SES_STORE)); } catch {}
  SESSION = prev && Date.now() - prev.t < RESUME_MS ? prev.id : newId();
  sessionStorage.setItem(SES_STORE, JSON.stringify({id: SESSION, t: Date.now()}));
  track('open');
  PING = setInterval(() => { track('ping'); sessionStorage.setItem(SES_STORE, JSON.stringify({id: SESSION, t: Date.now()})); }, 60e3);
}
function sessionEnd() {
  if (!SESSION) return;
  sessionStorage.setItem(SES_STORE, JSON.stringify({id: SESSION, t: Date.now()}));
  track('close'); clearInterval(PING); SESSION = null;
}
document.addEventListener('visibilitychange', () => {
  if ($('#app').hidden) return;
  document.visibilityState === 'visible' ? sessionStart() : sessionEnd();
});
addEventListener('pagehide', sessionEnd);
$('#refresh').addEventListener('click', () => location.reload());


// Paket kartı: tedarikçiler duruma göre gruplu
function vendorBreakdown(rows) {
  const n = rows.length || 1;
  const order = ['offer', 'yes', 'pend', 'no'];
  const bar = order.map(k => { const c = rows.filter(r => r.st === k).length;
    return c ? `<span class="s-${k}" style="width:${c / n * 100}%"></span>` : ''; }).join('');
  const groups = order.filter(k => rows.some(r => r.st === k)).map(k => {
    const g = rows.filter(r => r.st === k);
    const names = g.map(r => `<span class="chip" title="${esc(r.vendor_full || r.vendor)}">${esc(r.vendor)}${k === 'offer' && r.offer_date ? ' · ' + fmt(r.offer_date) : ''}${isIncomplete(r) ? ' · eksik doküman' : ''}</span>`).join('');
    return `<div class="grp"><div class="gh"><span class="sw s-${k}"></span>${STATE_TR[k]} <b>${g.length}</b></div><div class="chips">${names}</div></div>`;
  }).join('');
  const zero = order.filter(k => !rows.some(r => r.st === k)).map(k => `<span><span class="sw s-${k}"></span>${STATE_TR[k]} 0</span>`).join('');
  return `<div class="vb"><div class="track">${bar}</div>${groups}${zero ? `<div class="zero">${zero}</div>` : ''}</div>`;
}

// --- Paketler sekmesi: çoklu seçimli filtreler (paket, firma, durum) ----------
// Aynı filtre içinde seçilenler "veya", farklı filtreler arasında "ve" ile birleşir.
// Durum filtresinde iki grup var: paketin Excel durumu ve tedarikçinin yanıt durumu.
const PF_STORE = 'hod-pkg-filters';
const PF = (() => { try { const o = JSON.parse(localStorage.getItem(PF_STORE)) || {};
  return {pkg: new Set(o.pkg), vendor: new Set(o.vendor), pstat: new Set(o.pstat), vst: new Set(o.vst)}; }
  catch { return {pkg: new Set(), vendor: new Set(), pstat: new Set(), vst: new Set()}; } })();
const savePF = () => localStorage.setItem(PF_STORE, JSON.stringify(Object.fromEntries(Object.entries(PF).map(([k, v]) => [k, [...v]]))));
const pkgKey = p => p.package + '|' + p.name;   // TBC kodlu paketler aynı kodu paylaşıyor

function drawPackages(d, rfq) {
  const pkgOpts = d.packages.map(p => [pkgKey(p), (p.package === 'TBC' ? '' : p.package + ' · ') + p.name]);
  const vendors = [...new Map(rfq.map(r => [r.vendor_id, r])).values()]
    .map(r => [r.vendor_id, r.vendor, rfq.filter(x => x.vendor_id === r.vendor_id).length, r.vendor_full])
    .sort((a, b) => a[1].localeCompare(b[1], 'tr'));
  const pstats = [...new Set(d.packages.map(p => p.status || '—'))];
  // Seçili ama artık veride olmayan değerleri temizle
  const keep = (set, vals) => [...set].forEach(v => { if (!vals.includes(v)) set.delete(v); });
  keep(PF.pkg, pkgOpts.map(o => o[0])); keep(PF.vendor, vendors.map(v => v[0])); keep(PF.pstat, pstats); keep(PF.vst, Object.keys(STATE_TR));

  const box = (f, v, label, extra = '', title = '') => `<label class="ms-o"${title ? ` title="${esc(title)}"` : ''}><input type="checkbox" data-f="${f}" value="${esc(v)}"${PF[f].has(v) ? ' checked' : ''}><span>${esc(label)}</span>${extra}</label>`;
  const bar = $('#pkgFilters');
  const cnt = n => `<em>${n}</em>`;

  // Seçenekler birbirine bağlı: her filtrenin listesi, DİĞER filtrelerin seçimine uyan veriden çıkar
  // (ör. P0001 seçiliyse Firma listesinde yalnız P0001'e RFQ gönderilen firmalar kalır).
  // Seçili bir değer veriyle eşleşmese de listede kalır ki kaldırılabilsin.
  const pkgOk = (p, skip) => (skip === 'pkg' || !PF.pkg.size || PF.pkg.has(pkgKey(p))) && (skip === 'pstat' || !PF.pstat.size || PF.pstat.has(p.status || '—'));
  const rowOk = (r, skip) => (skip === 'vendor' || !PF.vendor.size || PF.vendor.has(r.vendor_id)) && (skip === 'vst' || !PF.vst.size || PF.vst.has(r.st));
  const rowFilterOn = skip => (skip !== 'vendor' && PF.vendor.size) || (skip !== 'vst' && PF.vst.size);
  const pkgRows = p => rfq.filter(r => r.package === p.package);
  // skip filtresi hariç diğer tüm filtrelere uyan paketler ve onların eşleşen satırları
  const facet = skip => d.packages.filter(p => pkgOk(p, skip)).map(p => ({p, rows: pkgRows(p).filter(r => rowOk(r, skip))}))
    .filter(x => !rowFilterOn(skip) || x.rows.length);
  const vis = (f, v, n) => n > 0 || PF[f].has(v);
  const drawOptions = () => {
    const fp = facet('pkg');
    bar.querySelector('[data-f=pkg] .ms-pop').innerHTML = pkgOpts.map(([k, l]) => {
      const x = fp.find(x => pkgKey(x.p) === k); const n = x ? x.rows.length : 0;
      return vis('pkg', k, x ? 1 : 0) ? box('pkg', k, l, x ? cnt(n) : cnt(0)) : ''; }).join('') || '<p class="ms-empty">Seçenek yok</p>';
    const fv = facet('vendor').flatMap(x => x.rows);
    const vopts = vendors.map(([id, n, , full]) => { const c = new Set(fv.filter(r => r.vendor_id === id).map(r => r.package)).size;
      return vis('vendor', id, c) ? box('vendor', id, n, cnt(c), full) : ''; }).join('');
    const vq = bar.querySelector('.ms-q');
    bar.querySelector('[data-f=vendor] .ms-opts').innerHTML = vopts || '<p class="ms-empty">Seçenek yok</p>';
    if (vq.value) vq.dispatchEvent(new Event('input', {bubbles: true}));
    const fs = facet('pstat'), fr = facet('vst').flatMap(x => x.rows);
    const ps = pstats.map(st => { const c = fs.filter(x => (x.p.status || '—') === st).length; return vis('pstat', st, c) ? box('pstat', st, st, cnt(c)) : ''; }).join('');
    const vs = Object.entries(STATE_TR).map(([k, l]) => { const c = fr.filter(r => r.st === k).length;
      return vis('vst', k, c) ? box('vst', k, l, cnt(c)).replace('<span>', `<span><span class="sw s-${k}"></span>`) : ''; }).join('');
    bar.querySelector('[data-f=status] .ms-pop').innerHTML =
      (ps ? '<div class="ms-g">Paket durumu</div>' + ps : '') + (vs ? '<div class="ms-g">Tedarikçi yanıtı</div>' + vs : '') || '<p class="ms-empty">Seçenek yok</p>';
  };

  const draw = () => {
    drawOptions();
    const vf = PF.vendor.size || PF.vst.size;
    const shown = facet(null).map(({p, rows}) => ({p, rows, all: pkgRows(p)}));

    const dl = closing => closing ? `${fmt(closing)} (${daysTo(closing) >= 0 ? daysTo(closing) + ' gün kaldı' : -daysTo(closing) + ' gün geçti'})` : '—';
    $('#pkgList').innerHTML = shown.map(({p, all, rows}) => `<div class="card"><div class="h"><b>${esc(p.package)} · ${esc(p.name)}</b><span class="pill" style="background:var(--accent)">${esc(p.status || '—')}</span></div>
      <dl><dt>Disiplin</dt><dd>${esc(p.discipline || '—')}</dd><dt>RFQ</dt><dd>${fmt(p.rfq_date)}</dd>
      <dt>Kapanış</dt><dd>${dl(p.closing)}</dd><dt>Tedarikçi</dt><dd>${all.length} (${all.filter(r => r.st === 'offer').length} teklif)</dd>
      ${p.budget_usd != null ? `<dt>Bütçe</dt><dd>${Number(p.budget_usd).toLocaleString('tr-TR')} USD</dd>` : ''}
      ${p.notes ? `<dt>Not</dt><dd>${esc(p.notes)}</dd>` : ''}</dl>
      ${vf ? `<p class="fnote">Filtre: ${rows.length}/${all.length} tedarikçi gösteriliyor</p>` : ''}
      ${vendorBreakdown(rows)}</div>`).join('') || '<p class="none">Bu filtrelere uyan paket yok.</p>';

    // Özet satırı: seçili değerler çip olarak, × ile tek tek kaldırılır
    const lbl = {pkg: k => pkgOpts.find(o => o[0] === k)?.[1], vendor: k => vendors.find(v => v[0] === k)?.[1], pstat: k => k, vst: k => STATE_TR[k]};
    const chips = Object.entries(PF).flatMap(([f, set]) => [...set].map(v => `<button class="fchip" data-f="${f}" data-v="${esc(v)}">${esc(lbl[f](v))} ×</button>`)).join('');
    $('#pkgFsum').innerHTML = `<span>${shown.length}/${d.packages.length} paket</span>${chips}${chips ? '<button class="link" id="pfClear">Filtreleri temizle</button>' : ''}`;
    bar.querySelectorAll('.ms').forEach(m => {
      const n = m.dataset.f === 'status' ? PF.pstat.size + PF.vst.size : PF[m.dataset.f].size;
      m.querySelector('summary i').textContent = n ? n : '';
      m.classList.toggle('on', n > 0);
    });
  };

  bar.onchange = e => { const c = e.target; if (c.type !== 'checkbox') return;
    c.checked ? PF[c.dataset.f].add(c.value) : PF[c.dataset.f].delete(c.value); savePF(); draw(); };
  bar.oninput = e => { if (!e.target.classList.contains('ms-q')) return;
    const q = e.target.value.toLocaleLowerCase('tr');
    e.target.nextElementSibling.querySelectorAll('.ms-o').forEach(o => o.hidden = !o.textContent.toLocaleLowerCase('tr').includes(q) && !(o.title || '').toLocaleLowerCase('tr').includes(q)); };
  $('#pkgFsum').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'pfClear') Object.values(PF).forEach(s => s.clear()); else PF[b.dataset.f].delete(b.dataset.v);
    savePF(); draw();
  };
  draw();
}
// Açılır listeler: biri açılınca diğerleri kapanır, dışarı dokununca kapanır
document.querySelectorAll('.ms').forEach(m => m.addEventListener('toggle', () => {
  if (m.open) document.querySelectorAll('.ms').forEach(o => { if (o !== m) o.open = false; });
}));
document.addEventListener('click', e => { if (!e.target.closest('.ms')) document.querySelectorAll('.ms[open]').forEach(m => m.open = false); });

// --- çizim -----------------------------------------------------------------
let DATA = null;
function render(d) {
  DATA = d;
  $('#lock').hidden = true; $('#app').hidden = false; $('#refresh').hidden = false;
  $('#whoami').textContent = getUser() + ' ·';
  if (document.visibilityState === 'visible') sessionStart();
  const ex = new Date(d.exported);
  $('#updated').textContent = 'Excel aktarımı: ' + ex.toLocaleString('tr-TR', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'});
  const rfq = d.rfq.map(r => ({...r, st: stateOf(r)}));
  const cnt = k => rfq.filter(r => r.st === k).length;

  $('#kpis').innerHTML = [
    [d.packages.length, 'Paket'], [rfq.length, 'Gönderilen RFQ'], [cnt('yes') + cnt('offer'), 'Katılım teyidi'],
    [cnt('offer'), 'Gelen teklif'], [cnt('pend'), 'Yanıt bekleniyor'],
  ].map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('');

  // Paket sayısı aşamalara göre (yatay çubuk grafik, satıra dokununca paketler açılır)
  const byStage = STAGES.map(() => []), unknown = [];
  d.packages.forEach(p => { const i = stageOf(p.status); (i >= 0 ? byStage[i] : unknown).push(p); });
  const maxN = Math.max(1, ...byStage.map(a => a.length), unknown.length);
  const stageRow = (label, num, pk) => {
    const w = pk.length / maxN * 100;
    const names = pk.map(p => `<span class="chip">${esc(p.package === 'TBC' ? '' : p.package + ' · ')}${esc(p.name)}</span>`).join('');
    return `<details class="sc-row${pk.length ? '' : ' empty'}"${pk.length ? '' : ' inert'}><summary>
      <span class="sc-l">${num ? `<i>${num}</i>` : ''}${esc(label)}</span>
      <span class="sc-t"><span class="sc-b" style="width:${w}%"></span></span>
      <b class="sc-n">${pk.length}</b></summary>${pk.length ? `<div class="chips">${names}</div>` : ''}</details>`;
  };
  $('#stageChart').innerHTML = `<div class="sc-head"><b>${d.packages.length}</b><span>toplam paket</span></div>` +
    STAGES.map(([n], i) => stageRow(n, i + 1, byStage[i])).join('') +
    (unknown.length ? stageRow('Aşama belirlenemedi', '', unknown) : '') +
    '<p class="hint">Satıra dokun: o aşamadaki paketler açılır.</p>';

  // Uyarılar: paket bazında gruplanır
  const al = [];
  for (const p of d.packages) {
    const rows = rfq.filter(r => r.package === p.package);
    const open = rows.filter(r => r.st === 'pend' || r.st === 'yes');
    const late = open.filter(r => r.closing && daysTo(r.closing) < 0);
    const soon = open.filter(r => r.closing && daysTo(r.closing) >= 0 && daysTo(r.closing) <= 3);
    const intent = rows.filter(r => r.st === 'pend' && r.rfq_date && (Date.now() - day(r.rfq_date)) > 48 * 36e5);
    const names = a => a.map(r => esc(r.vendor)).join(', ');
    if (late.length) al.push(['red', `<b>${esc(p.package)}</b> kapanış geçti, teklif yok (${late.length}): ${names(late)}`]);
    if (soon.length) al.push(['', `<b>${esc(p.package)}</b> kapanışa ${daysTo(soon[0].closing)} gün (${fmt(soon[0].closing)}), ${soon.length} teklif bekleniyor`]);
    if (intent.length) al.push(['', `<b>${esc(p.package)}</b> katılım teyidi 48 saati geçti (${intent.length}): ${names(intent)}`]);
    for (const r of rows.filter(isIncomplete)) {
      const due = docDue(r), over = due && daysTo(due) < 0;
      al.push([over ? 'red' : '', `<b>${esc(p.package)}</b> ${esc(r.vendor)}: teklif geldi, doküman eksik${due ? (over ? ` (son tarih ${fmt(due)} geçti)` : ` (son tarih ${fmt(due)})`) : ''}`]);
    }
  }
  $('#alerts').innerHTML = al.length ? al.map(([c, t]) => `<li class="${c}">${t}</li>`).join('') : '<li class="ok">Açık uyarı yok.</li>';

  $('#pipeline').innerHTML = d.packages.map(p => {
    const i = stageOf(p.status);
    const steps = STAGES.map(([n], j) => `<i class="${j < i ? 'done' : j === i ? 'cur' : ''}" title="${n}">${j + 1}</i>`).join('');
    const now = i >= 0 ? `<b>${i + 1}/9 · ${STAGES[i][0]}</b>` : `<b>Aşama belirlenemedi</b>`;
    const next = i >= 0 && i < STAGES.length - 1 ? `Sıradaki: ${STAGES[i + 1][0]}` : (i === STAGES.length - 1 ? 'Son aşama' : '');
    const list = STAGES.map(([n], j) => `<li class="${j < i ? 'done' : j === i ? 'cur' : ''}">${n}</li>`).join('');
    return `<div class="pipe"><div class="t"><b>${esc(p.package)} · ${esc(p.name)}</b></div>
      <div class="now">${now}<span>${next}</span></div>
      <div class="steps">${steps}</div>
      <details><summary>Tüm aşamalar · Excel durumu: ${esc(p.status || '—')}</summary><ol class="stagelist">${list}</ol></details></div>`;
  }).join('');

  $('#bars').innerHTML = d.packages.map(p => {
    const rows = rfq.filter(r => r.package === p.package), n = rows.length || 1;
    const seg = ['offer','yes','pend','no'].map(k => { const c = rows.filter(r => r.st === k).length;
      return c ? `<span class="s-${k}" style="width:${c / n * 100}%" title="${STATE_TR[k]}: ${c}"></span>` : ''; }).join('');
    return `<div class="bar"><div class="t"><span>${esc(p.package)} · ${esc(p.name)}</span><span>${rows.filter(r => r.st === 'offer').length}/${rows.length} teklif</span></div><div class="track">${seg}</div></div>`;
  }).join('');

  drawPackages(d, rfq);

  const fp = $('#fPkg');
  fp.innerHTML = '<option value="">Tüm paketler</option>' + d.packages.map(p => `<option value="${esc(p.package)}">${esc(p.package)} · ${esc(p.name)}</option>`).join('');
  const drawRfq = () => {
    const rows = rfq.filter(r => (!fp.value || r.package === fp.value) && (!$('#fState').value || r.st === $('#fState').value));
    $('#rfqList').innerHTML = rows.map(r => `<div class="card"><div class="h"><b>${esc(r.vendor)}</b><span class="pill s-${r.st}">${STATE_TR[r.st]}</span></div>
      <dl><dt>Paket</dt><dd>${esc(r.package)} · ${esc(r.package_name)}</dd><dt>RFQ</dt><dd>${fmt(r.rfq_date)}</dd><dt>Kapanış</dt><dd>${fmt(r.closing)}</dd>
      <dt>Bid intent</dt><dd>${esc(r.bid_intent)}</dd><dt>Teklif</dt><dd>${esc(r.offer_status)}${r.offer_date ? ' · ' + fmt(r.offer_date) : ''}</dd>
      ${r.notes ? `<dt>Not</dt><dd>${esc(r.notes)}</dd>` : ''}</dl></div>`).join('') || '<p>Kayıt yok.</p>';
    $('#rfqTable').innerHTML = '<thead><tr><th>Paket</th><th>Tedarikçi</th><th>Durum</th><th>RFQ</th><th>Kapanış</th><th>Bid intent</th><th>Teklif</th><th>Not</th></tr></thead><tbody>' +
      rows.map(r => `<tr><td>${esc(r.package)} · ${esc(r.package_name)}</td><td>${esc(r.vendor)}</td><td><span class="pill s-${r.st}">${STATE_TR[r.st]}</span></td>
        <td>${fmt(r.rfq_date)}</td><td>${fmt(r.closing)}</td><td>${esc(r.bid_intent)}</td><td>${esc(r.offer_status)}${r.offer_date ? ' · ' + fmt(r.offer_date) : ''}</td><td>${esc(r.notes || '')}</td></tr>`).join('') + '</tbody>';
  };
  fp.onchange = drawRfq; $('#fState').onchange = drawRfq; drawRfq();

  const vendors = [...new Map(rfq.map(r => [r.vendor_id, r.vendor])).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  $('#matrix').innerHTML = `<thead><tr><th>Tedarikçi</th>${d.packages.map(p => `<th title="${esc(p.name)}">${esc(p.package)}</th>`).join('')}</tr></thead><tbody>` +
    vendors.map(([id, name]) => `<tr><td>${esc(name)}</td>${d.packages.map(p => {
      const r = rfq.find(x => x.vendor_id === id && x.package === p.package);
      return `<td><span class="sw s-${r ? r.st : 'none'}" title="${r ? STATE_TR[r.st] : 'RFQ yok'}"></span></td>`; }).join('')}</tr>`).join('') + '</tbody>';
}

document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
  document.querySelectorAll('.tab').forEach(t => t.hidden = t.id !== 'tab-' + b.dataset.tab);
  window.scrollTo({top: 0});
}));

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(r => r.update());
  // Yeni sürüm devreye girince sayfayı bir kez yenile
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !window.__reloaded) { window.__reloaded = true; location.reload(); } });
}
start();
