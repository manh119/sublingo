// SubLingo – tab Video: danh sách video gửi từ extension + trình phát học tập (xem / nghe chép / nói theo).
{
const $ = id => document.getElementById(id);
const { esc } = SL;
const PREFIX = SubLingoSync.VIDEO_PREFIX;
const LIST_KEY = 'sublingo-videolist', POS_KEY = 'sublingo-videopos', CACHE_KEYS = 'sublingo-vcache';
const load = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const fmtT = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0'); };

let videos = load(LIST_KEY, []);   // [{id, gid, title, raw, updated}]
let positions = load(POS_KEY, {});  // id -> {t, idx, n}

/* ================= DANH SÁCH ================= */
function renderList(note) {
  const tok = SL.token();
  $('vNote').textContent = note || '';
  if (!tok) {
    $('vList').innerHTML = `<div class="empty"><b>Chưa bật đồng bộ</b><br>Vào tab <b>Đồng bộ</b> dán GitHub token để nhận video gửi từ máy tính.
      <div class="acts" style="justify-content:center"><button class="btn" id="vSetup">Thiết lập</button></div></div>`;
    $('vSetup').onclick = () => SL.tab('settings');
    return;
  }
  if (!videos.length) {
    $('vList').innerHTML = `<div class="empty"><b>Chưa có video nào</b><br>Trên máy tính, mở video YouTube có phụ đề tiếng Anh và bấm nút
      <b>📱 Gửi sang điện thoại</b> ở góc trên bên phải video. Video sẽ hiện ở đây.</div>`;
    return;
  }
  $('vList').innerHTML = videos.map((v, i) => {
    const p = positions[v.id];
    const pct = p && p.n ? Math.min(100, Math.round((p.idx + 1) / p.n * 100)) : 0;
    return `<button class="vcard" data-i="${i}">
      <img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg" alt="" loading="lazy">
      <div><b>${esc(v.title || v.id)}</b><small>${p ? 'Đã học ' + pct + '%' : 'Chưa xem'} · ${new Date(v.updated).toLocaleDateString('vi-VN')}</small>
      ${p ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div></button>`;
  }).join('');
  $('vList').querySelectorAll('.vcard').forEach(b => b.onclick = () => openVideo(videos[+b.dataset.i]));
}

let refreshing = false;
async function refresh() {
  const tok = SL.token();
  if (!tok || refreshing) { renderList(); return; }
  refreshing = true;
  renderList('Đang tải danh sách…');
  try {
    const found = [];
    for (let page = 1; page <= 10; page++) {
      const list = await SL.gh(`/gists?per_page=100&page=${page}`, tok);
      for (const g of list) for (const [name, f] of Object.entries(g.files || {})) {
        if (!name.startsWith(PREFIX)) continue;
        found.push({ id: name.slice(PREFIX.length).replace(/\.json$/, ''), gid: g.id, raw: f.raw_url,
          title: (g.description || '').replace(/^SubLingo video:\s*/, ''), updated: Date.parse(g.updated_at) || Date.now() });
      }
      if (list.length < 100) break;
    }
    found.sort((a, b) => b.updated - a.updated);
    videos = found; store(LIST_KEY, videos);
    renderList(videos.length ? '' : '');
  } catch (e) { renderList('Không tải được danh sách: ' + e.message); }
  refreshing = false;
}
$('vRefresh').onclick = refresh;

async function getTranscript(v) {
  const key = 'sublingo-vt-' + v.id;
  const cached = load(key, null);
  if (cached && cached.updated === v.updated) return cached.data;
  const r = await fetch(v.raw, { cache: 'no-store' });
  if (!r.ok) throw new Error('Không tải được phụ đề (HTTP ' + r.status + ')');
  const data = await r.json();
  // bộ nhớ đệm tối đa 6 video gần nhất
  let keys = load(CACHE_KEYS, []).filter(k => k !== key);
  keys.unshift(key);
  while (keys.length > 6) { try { localStorage.removeItem(keys.pop()); } catch {} }
  if (!store(key, { updated: v.updated, data })) { for (const k of keys.slice(1)) try { localStorage.removeItem(k); } catch {} keys = [key]; store(key, { updated: v.updated, data }); }
  store(CACHE_KEYS, keys);
  return data;
}

/* ================= TRÌNH PHÁT ================= */
let ytReady = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    if (window.YT && YT.Player) return resolve();
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytReady = null; reject(new Error('Không tải được trình phát YouTube')); };
    document.head.appendChild(s);
  });
  return ytReady;
}

const P = {
  v: null, data: null, cues: [], player: null, timer: 0, idx: -1, locked: null, lastT: 0,
  mode: 'watch', loop: false, pauseEach: false, rate: 1, hideEn: false, hideVi: false, userScrollAt: 0
};

function findIdx(t) {
  const c = P.cues; let lo = 0, hi = c.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].s <= t + 0.05) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

async function openVideo(v) {
  P.v = v;
  document.body.classList.add('playing');
  const el = $('player');
  el.hidden = false;
  el.innerHTML = `<div class="pbar"><button id="pBack" aria-label="Quay lại">← Quay lại</button><div class="ttl">${esc(v.title)}</div></div>
    <div class="pv"><div id="ytp"></div></div><div class="pscroll"><p class="note">Đang tải phụ đề…</p></div>`;
  $('pBack').onclick = closePlayer;
  history.pushState({ player: 1 }, '');
  try {
    const [data] = await Promise.all([getTranscript(v), loadYT()]);
    if (P.v !== v) return;
    P.data = data; P.cues = data.cues || [];
    buildUI();
    const pos = positions[v.id];
    P.player = new YT.Player('ytp', {
      videoId: v.id,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 0, iv_load_policy: 3, start: pos ? Math.floor(pos.t) : 0, origin: location.origin },
      events: {
        onReady: () => { try { P.player.setPlaybackRate(P.rate); } catch {} },
        onStateChange: e => { if (e.data === 1) startTimer(); },
        onError: e => {
          const msg = (e.data === 101 || e.data === 150) ? 'Chủ video không cho phát ngoài YouTube.' : 'Lỗi trình phát (' + e.data + ').';
          SL.toast(msg + ' Bạn vẫn đọc được phụ đề bên dưới.');
        }
      }
    });
    P.idx = pos ? pos.idx : -1;
    renderCur(); markLine(); startTimer();
  } catch (e) {
    el.querySelector('.pscroll').innerHTML = `<p class="note">${esc(e.message)}</p>`;
  }
}

function closePlayer(fromPop) {
  savePos();
  clearInterval(P.timer); P.timer = 0;
  try { P.player && P.player.destroy(); } catch {}
  P.player = null; P.v = null; P.locked = null;
  $('player').hidden = true; $('player').innerHTML = '';
  document.body.classList.remove('playing');
  hideSheet();
  if (fromPop !== true && history.state && history.state.player) history.back();
  renderList();
}
addEventListener('popstate', () => { if (!$('player').hidden) closePlayer(true); });

function savePos() {
  if (!P.v || !P.player || !P.player.getCurrentTime) return;
  try { positions[P.v.id] = { t: P.player.getCurrentTime(), idx: Math.max(0, P.idx), n: P.cues.length }; store(POS_KEY, positions); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') savePos(); });

function buildUI() {
  const el = $('player');
  el.querySelector('.pscroll').remove();
  el.insertAdjacentHTML('beforeend', `
    <div class="ctrl" id="ctrl">
      <button data-a="prev" aria-label="Câu trước">⏮</button>
      <button data-a="replay" aria-label="Nghe lại câu">⟲ Câu</button>
      <button data-a="next" aria-label="Câu sau">⏭</button>
      <button data-a="loop" aria-pressed="${P.loop}">🔁 Lặp</button>
      <button data-a="pause" aria-pressed="${P.pauseEach}">⏸ Từng câu</button>
      <select data-a="rate" aria-label="Tốc độ">${[0.5, 0.75, 0.9, 1, 1.25].map(r => `<option value="${r}"${r === P.rate ? ' selected' : ''}>${r}x</option>`).join('')}</select>
      <button data-a="en" aria-pressed="${!P.hideEn}">EN</button>
      <button data-a="vi" aria-pressed="${!P.hideVi}">VI</button>
    </div>
    <div class="pmodes" id="pmodes">
      <button data-m="watch" aria-pressed="true">Xem</button>
      <button data-m="dict" aria-pressed="false">Nghe chép</button>
      <button data-m="shadow" aria-pressed="false">Nói theo</button>
    </div>
    <div class="pscroll" id="pscroll"><div id="cur"></div><div id="lines"></div></div>`);
  $('ctrl').onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
    const a = b.dataset.a;
    if (a === 'prev') playCue(Math.max(0, P.idx - 1));
    if (a === 'next') playCue(Math.min(P.cues.length - 1, P.idx + 1));
    if (a === 'replay') playCue(Math.max(0, P.idx));
    if (a === 'loop') { P.loop = !P.loop; b.setAttribute('aria-pressed', P.loop); if (P.loop) P.locked = Math.max(0, P.idx); }
    if (a === 'pause') { P.pauseEach = !P.pauseEach; b.setAttribute('aria-pressed', P.pauseEach); P.locked = P.pauseEach ? Math.max(0, P.idx) : null; }
    if (a === 'en') { P.hideEn = !P.hideEn; b.setAttribute('aria-pressed', !P.hideEn); $('pscroll').classList.toggle('hideEn', P.hideEn); }
    if (a === 'vi') { P.hideVi = !P.hideVi; b.setAttribute('aria-pressed', !P.hideVi); $('pscroll').classList.toggle('hideVi', P.hideVi); }
  };
  $('ctrl').querySelector('select').onchange = e => { P.rate = +e.target.value; try { P.player.setPlaybackRate(P.rate); } catch {} };
  $('pmodes').onclick = e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    setMode(b.dataset.m);
  };
  $('lines').innerHTML = P.cues.map((c, i) => `<div class="line" data-i="${i}"><time>${fmtT(c.s)}</time><div><div class="en">${esc(c.t)}</div>${c.tr ? `<div class="vi">${esc(c.tr)}</div>` : ''}</div></div>`).join('');
  $('lines').onclick = e => { const l = e.target.closest('.line'); if (l) playCue(+l.dataset.i); };
  $('pscroll').addEventListener('touchmove', () => { P.userScrollAt = Date.now(); }, { passive: true });
  $('pscroll').addEventListener('wheel', () => { P.userScrollAt = Date.now(); }, { passive: true });
  $('cur').onclick = onCurClick;
}

function setMode(m) {
  P.mode = m;
  $('pmodes').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.m === m));
  // nghe chép & nói theo: dừng sau mỗi câu, ẩn danh sách để không lộ đáp án
  P.pauseEach = m !== 'watch' ? true : P.pauseEach;
  $('ctrl').querySelector('[data-a="pause"]').setAttribute('aria-pressed', P.pauseEach);
  $('lines').hidden = m === 'dict';
  P.locked = Math.max(0, P.idx);
  if (m !== 'watch' && P.idx < 0) P.idx = 0;
  renderCur();
}

function playCue(i) {
  if (!P.cues[i]) return;
  P.idx = i; P.locked = i; P.userScrollAt = 0;
  renderCur(); markLine();
  hideSheet();
  if (P.player && P.player.seekTo) { P.player.seekTo(P.cues[i].s, true); P.player.playVideo(); }
}

function startTimer() {
  if (P.timer) return;
  P.timer = setInterval(tick, 120);
}
function tick() {
  const pl = P.player;
  if (!pl || !pl.getCurrentTime || !pl.getPlayerState) return;
  const t = pl.getCurrentTime(), st = pl.getPlayerState();
  const jumped = Math.abs(t - P.lastT) > 1.5;
  P.lastT = t;
  const i = findIdx(t);
  if (st === 1 && (P.loop || P.pauseEach)) {
    if (P.locked == null || jumped) P.locked = Math.max(0, i);
    const c = P.cues[P.locked];
    if (c && t >= c.e - 0.06) {
      if (P.loop) { pl.seekTo(c.s, true); return; }
      pl.pauseVideo();
      if (P.mode === 'watch') P.locked = Math.min(P.cues.length - 1, P.locked + 1);
      return;
    }
  }
  if (i !== P.idx && i >= 0 && !(P.mode !== 'watch' && P.locked != null && i > P.locked)) {
    P.idx = i; renderCur(); markLine();
  }
  if (st === 1 && Date.now() % 5000 < 130) savePos();
}

function markLine() {
  const lines = $('lines'); if (!lines) return;
  const old = lines.querySelector('.line.act'); if (old) old.classList.remove('act');
  const el = lines.querySelector(`.line[data-i="${P.idx}"]`);
  if (!el) return;
  el.classList.add('act');
  if (Date.now() - P.userScrollAt > 4000 && !lines.hidden) {
    const sc = $('pscroll');
    const top = el.offsetTop - sc.offsetTop - sc.clientHeight / 2 + el.clientHeight;
    sc.scrollTo({ top, behavior: 'smooth' });
  }
}

/* ---------- câu hiện tại ---------- */
function wordsHTML(text) {
  const saved = SL.savedSet();
  return text.split(/(\s+)/).map(tok => {
    if (!tok.trim()) return ' ';
    const m = tok.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);
    if (!m || !m[2]) return esc(tok);
    return esc(m[1]) + `<span class="wd${saved.has(m[2].toLowerCase()) ? ' sv' : ''}" data-w="${esc(m[2])}">${esc(m[2])}</span>` + esc(m[3]);
  }).join('');
}

function renderCur() {
  const box = $('cur'); if (!box) return;
  const i = Math.max(0, P.idx), c = P.cues[i];
  if (!c) { box.innerHTML = '<div class="cur"><p class="note">Video này không có câu phụ đề nào.</p></div>'; return; }
  const meta = `<div class="meta"><span>Câu ${i + 1}/${P.cues.length}</span><span>${fmtT(c.s)}</span></div>`;
  if (P.mode === 'watch') {
    box.innerHTML = `<div class="cur">${meta}<div class="en">${wordsHTML(c.t)}</div>${c.tr ? `<div class="vi">${esc(c.tr)}</div>` : ''}</div>`;
  } else if (P.mode === 'dict') {
    box.innerHTML = `<div class="cur dict">${meta}
      <div class="acts" style="margin-top:0"><button class="btn" data-x="play">▶ Nghe câu</button><button class="btn ghost" data-x="slow">🐢 Nghe chậm</button></div>
      <textarea class="in" id="dIn" placeholder="Gõ lại những gì bạn nghe được…" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
      <div class="acts"><button class="btn" data-x="check">Kiểm tra</button><button class="btn ghost" data-x="show">Xem đáp án</button><button class="btn ghost" data-x="next">Câu tiếp →</button></div>
      <div id="dRes"></div></div>`;
  } else {
    const canSR = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    box.innerHTML = `<div class="cur">${meta}<div class="en">${wordsHTML(c.t)}</div>${c.tr ? `<div class="vi">${esc(c.tr)}</div>` : ''}
      <div class="acts"><button class="btn ghost" data-x="play">▶ Nghe mẫu</button>
      ${canSR ? '<button class="btn" data-x="rec">🎤 Nói theo</button>' : ''}<button class="btn ghost" data-x="next">Câu tiếp →</button></div>
      ${canSR ? '' : '<p class="note" style="margin-top:8px">Trình duyệt này không hỗ trợ chấm phát âm. Bạn vẫn nghe mẫu và tự nói theo được.</p>'}
      <div id="sRes"></div></div>`;
  }
}

/* ---------- so khớp câu (nghe chép / nói theo) ---------- */
const norm = s => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').split(/\s+/).filter(Boolean);
function compare(target, said) {
  const a = norm(target), b = norm(said);
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const hit = new Array(a.length).fill(false);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { hit[i] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  const words = target.split(/\s+/).filter(Boolean);
  let k = 0;
  const html = words.map(w => {
    const n = norm(w); if (!n.length) return esc(w);
    const ok = n.every(() => hit[k++]);
    return `<span class="${ok ? 'ok1' : 'miss'}">${esc(w)}</span>`;
  }).join(' ');
  return { html, score: a.length ? Math.round(hit.filter(Boolean).length / a.length * 100) : 0 };
}

let rec = null;
async function onCurClick(e) {
  const c = P.cues[Math.max(0, P.idx)];
  const w = e.target.closest('.wd');
  if (w && c) { openWord(w, c); return; }
  const x = e.target.closest('[data-x]'); if (!x || !c) return;
  const a = x.dataset.x;
  if (a === 'play' || a === 'slow') {
    if (a === 'slow') { try { P.player.setPlaybackRate(0.75); } catch {} setTimeout(() => { try { P.player.setPlaybackRate(P.rate); } catch {} }, (c.e - c.s) / 0.75 * 1000 + 600); }
    playCue(P.idx < 0 ? 0 : P.idx);
  }
  if (a === 'next') { const n = Math.min(P.cues.length - 1, Math.max(0, P.idx) + 1); P.idx = n; P.locked = n; renderCur(); markLine(); if (P.mode !== 'watch') playCue(n); }
  if (a === 'check' || a === 'show') {
    const r = compare(c.t, a === 'show' ? '' : $('dIn').value);
    $('dRes').innerHTML = `<div class="res">${a === 'check' ? `<div class="score">${r.score}%</div>` : ''}${r.html}</div>${c.tr ? `<div class="vi" style="color:var(--tr);margin-top:6px">${esc(c.tr)}</div>` : ''}`;
  }
  if (a === 'rec') {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    try { P.player.pauseVideo(); } catch {}
    if (rec) { try { rec.stop(); } catch {} rec = null; x.textContent = '🎤 Nói theo'; return; }
    rec = new SR(); rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 1;
    x.textContent = '⏹ Dừng';
    $('sRes').innerHTML = '<p class="note" style="margin-top:8px">Đang nghe… hãy đọc câu trên.</p>';
    rec.onresult = ev => {
      const said = ev.results[0][0].transcript;
      const r = compare(c.t, said);
      $('sRes').innerHTML = `<div class="res"><div class="score">${r.score}%</div>${r.html}<div class="note" style="margin-top:6px">Máy nghe được: “${esc(said)}”</div></div>`;
    };
    rec.onerror = ev => { $('sRes').innerHTML = `<p class="note" style="margin-top:8px">Không nghe được (${esc(ev.error)}). Kiểm tra quyền micro rồi thử lại.</p>`; };
    rec.onend = () => { rec = null; const b = $('cur').querySelector('[data-x="rec"]'); if (b) b.textContent = '🎤 Nói theo'; };
    rec.start();
  }
}

/* ---------- tra từ trong video ---------- */
function hideSheet() { $('sheet').hidden = true; document.querySelectorAll('.wd.on').forEach(x => x.classList.remove('on')); }
$('sheet').onclick = e => { if (e.target === $('sheet')) hideSheet(); };

// Cụm từ: từ được chạm + 1–2 từ phía sau (figure → "figure out", "figure out what")
function phrasesFrom(el) {
  const all = [...el.parentNode.querySelectorAll('.wd')];
  const i = all.indexOf(el), out = [];
  let p = el.dataset.w;
  for (let k = 1; k <= 2 && all[i + k]; k++) { p += ' ' + all[i + k].dataset.w; out.push(p); }
  return out;
}

async function openWord(el, c, phrase) {
  try { P.player.pauseVideo(); } catch {}
  document.querySelectorAll('.wd.on').forEach(x => x.classList.remove('on'));
  el.classList.add('on');
  const word = phrase || el.dataset.w;
  const chips = phrasesFrom(el).filter(p => p !== word);
  const sheet = $('sheetIn');
  $('sheet').hidden = false;
  sheet.innerHTML = `<div class="hw">${esc(word)}</div><p class="note">Đang tra…</p>`;
  try {
    const f = await SL.lookup(word, c.t, c.tr);
    if ($('sheet').hidden) return;
    const saved = SL.savedSet().has(f.key);
    sheet.innerHTML = `<div class="hw">${esc(f.word)} <button class="say" id="wSay" aria-label="Phát âm" style="margin:0 0 0 6px;vertical-align:middle">🔊</button></div>
      ${f.phonetic ? `<div class="ph" style="color:var(--blue)">${esc(f.phonetic)}</div>` : ''}
      <div class="mean" style="margin-top:8px">${esc(f.meaning)}<span class="tagc">${f.fromCtx ? 'nghĩa trong câu' : 'nghĩa phổ biến'}</span></div>
      ${f.meanings ? `<div class="oth">${esc(f.meanings)}</div>` : ''}
      <div class="sent" style="font-size:16px;margin-top:12px">${esc(c.t)}</div>
      ${c.tr ? `<div class="tr">${esc(c.tr)}</div>` : ''}
      <div class="grid" style="margin-top:12px"><input class="in" id="wMean" value="${esc(f.meaning)}" aria-label="Sửa nghĩa trước khi lưu"></div>
      <div class="acts"><button class="btn" id="wSave">${saved ? 'Cập nhật từ' : '+ Lưu từ'}</button><button class="btn ghost" id="wGo">▶ Xem tiếp</button></div>
      ${chips.length || phrase ? `<p class="note" style="margin:12px 0 0">Tra cả cụm:</p><div class="acts" id="wChips">${(phrase ? [el.dataset.w] : []).concat(chips).map(p => `<button class="btn ghost" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>` : ''}`;
    const wc = $('wChips');
    if (wc) wc.onclick = e => { const b = e.target.closest('[data-p]'); if (b) openWord(el, c, b.dataset.p === el.dataset.w ? null : b.dataset.p); };
    $('wSay').onclick = () => SL.speak(f.word);
    $('wGo').onclick = () => { hideSheet(); try { P.player.playVideo(); } catch {} };
    $('wSave').onclick = () => {
      SL.saveFound(f, $('wMean').value.trim(), { url: `https://www.youtube.com/watch?v=${encodeURIComponent(P.v.id)}&t=${Math.floor(c.s)}s`, title: P.v.title, time: Math.floor(c.s) });
      SL.toast('Đã lưu “' + f.word + '”');
      $('wSave').textContent = '✓ Đã lưu'; $('wSave').disabled = true;
      if (P.mode !== 'dict') renderCur();
    };
  } catch (e) { sheet.innerHTML = `<div class="hw">${esc(word)}</div><p class="note">${esc(e.message)}</p>`; }
}

window.SLVideo = { showList: () => { renderList(); if (SL.token() && !refreshing) refresh(); } };
renderList();
if (SL.token()) refresh();
}
