// SubLingo – chuyển phụ đề YouTube (json3 hoặc srv3/XML) thành danh sách câu {s, e, t} (giây).
(function (root) {
  'use strict';
  const clean = s => (s || '').replace(/[​ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n));

  function fromJson3(text) {
    const d = JSON.parse(text);
    const raw = [];
    for (const ev of d.events || []) {
      if (!ev.segs) continue;
      const t = clean(ev.segs.map(s => s.utf8 || '').join(''));
      if (!t) continue;
      const s = (ev.tStartMs || 0) / 1000;
      raw.push({ s, e: s + (ev.dDurationMs || 2000) / 1000, t });
    }
    return raw;
  }

  const attr = (tag, name) => { const m = tag.match(new RegExp('\\b' + name + '="([\\d.]+)"')); return m ? +m[1] : NaN; };
  function fromXml(text) {
    const raw = [];
    // srv3: <p t="ms" d="ms">…</p> ; srv1: <text start="s" dur="s">…</text>
    const reP = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
    let m;
    while ((m = reP.exec(text))) {
      const s = attr(m[1], 't'), d = attr(m[1], 'd');
      const t = clean(decode(m[2].replace(/<[^>]+>/g, '')));
      if (t && !isNaN(s)) raw.push({ s: s / 1000, e: (s + (isNaN(d) ? 2000 : d)) / 1000, t });
    }
    if (raw.length) return raw;
    const reT = /<text\b([^>]*)>([\s\S]*?)<\/text>/g;
    while ((m = reT.exec(text))) {
      const s = attr(m[1], 'start'), d = attr(m[1], 'dur');
      const t = clean(decode(decode(m[2].replace(/<[^>]+>/g, ''))));
      if (t && !isNaN(s)) raw.push({ s, e: s + (isNaN(d) ? 2 : d), t });
    }
    return raw;
  }

  // Gộp các dòng ngắn thành câu dễ đọc: nối tiếp khi câu trước chưa có dấu kết thúc và chưa quá dài.
  function toSentences(raw, maxLen = 130) {
    raw.sort((a, b) => a.s - b.s);
    for (let i = 0; i < raw.length; i++) {
      if (i + 1 < raw.length) raw[i].e = Math.min(raw[i].e, raw[i + 1].s);
      if (raw[i].e <= raw[i].s) raw[i].e = raw[i].s + 0.4;
    }
    const out = [];
    for (const c of raw) {
      if (/^\[.*\]$/.test(c.t)) continue; // [Music], [Applause]
      const last = out[out.length - 1];
      if (last && !/[.!?…"”)]$/.test(last.t) && last.t.length + c.t.length + 1 <= maxLen && c.s - last.e < 1.2) {
        last.t += ' ' + c.t;
        last.e = c.e;
      } else out.push({ s: c.s, e: c.e, t: c.t });
    }
    return out.map(c => ({ s: Math.round(c.s * 100) / 100, e: Math.round(c.e * 100) / 100, t: c.t }));
  }

  function parse(text) {
    text = (text || '').trim();
    if (!text) return [];
    const raw = text[0] === '{' ? fromJson3(text) : fromXml(text);
    return toSentences(raw);
  }

  root.SubLingoCaptions = { parse, toSentences };
})(typeof self !== 'undefined' ? self : globalThis);
