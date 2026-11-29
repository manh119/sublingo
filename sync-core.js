// SubLingo – lõi đồng bộ qua GitHub Gist. Dùng chung cho extension (service worker) và web app điện thoại.
(function (root) {
  'use strict';
  const GH = 'https://api.github.com';
  const FILE = 'sublingo-words.json';
  const TOMBSTONE_TTL = 120 * 864e5; // giữ dấu "đã xoá" 120 ngày

  const wmod = w => +(w && w.mod) || +(w && w.added) || 0;

  // Gộp hai bản dữ liệu {words, deleted}: mỗi từ giữ bản sửa sau cùng; xoá thắng nếu xoá sau lần sửa cuối.
  function merge(a, b) {
    a = a || {}; b = b || {};
    const aw = a.words || {}, bw = b.words || {};
    const deleted = {};
    const cutoff = Date.now() - TOMBSTONE_TTL;
    for (const src of [a.deleted || {}, b.deleted || {}])
      for (const [k, t] of Object.entries(src))
        if (+t > cutoff) deleted[k] = Math.max(deleted[k] || 0, +t);
    const words = {};
    for (const k of new Set([...Object.keys(aw), ...Object.keys(bw)])) {
      const x = aw[k], y = bw[k];
      const w = !x ? y : !y ? x : (wmod(y) > wmod(x) ? y : x);
      if (!w) continue;
      if (deleted[k] && deleted[k] >= wmod(w)) continue;
      if (deleted[k]) delete deleted[k];
      words[k] = w;
    }
    return { words, deleted };
  }

  // So sánh hai bản theo nội dung (không phụ thuộc thứ tự khoá)
  function same(a, b) {
    const ak = Object.keys(a.words || {}), bk = Object.keys(b.words || {});
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
      const x = a.words[k], y = (b.words || {})[k];
      if (!y || wmod(x) !== wmod(y) || JSON.stringify(x.srs) !== JSON.stringify(y.srs)) return false;
    }
    const ad = a.deleted || {}, bd = b.deleted || {};
    const dk = Object.keys(ad);
    if (dk.length !== Object.keys(bd).length) return false;
    return dk.every(k => ad[k] === bd[k]);
  }

  async function gh(path, token, opts = {}) {
    const headers = {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (opts.body) headers['Content-Type'] = 'application/json';
    const r = await fetch(GH + path, { ...opts, headers, cache: 'no-store' });
    if (r.status === 401) throw new Error('Token GitHub không hợp lệ hoặc đã hết hạn');
    if (r.status === 403 || r.status === 404) {
      const e = new Error(r.status === 404 ? 'Không tìm thấy dữ liệu (404) – token có quyền "gist" chưa?' : 'GitHub từ chối (403) – token cần quyền "gist"');
      e.status = r.status; throw e;
    }
    if (!r.ok) throw new Error('GitHub lỗi ' + r.status);
    return r.status === 204 ? null : r.json();
  }

  async function findOrCreate(token) {
    for (let page = 1; page <= 10; page++) {
      const list = await gh(`/gists?per_page=100&page=${page}`, token);
      const g = list.find(g => g.files && g.files[FILE]);
      if (g) return g.id;
      if (list.length < 100) break;
    }
    const g = await gh('/gists', token, {
      method: 'POST',
      body: JSON.stringify({
        description: 'SubLingo – từ vựng (đồng bộ tự động, đừng xoá)',
        public: false,
        files: { [FILE]: { content: JSON.stringify({ app: 'sublingo', v: 1, words: {}, deleted: {} }) } }
      })
    });
    return g.id;
  }

  async function read(token, id) {
    const g = await gh('/gists/' + id, token);
    const f = g.files && g.files[FILE];
    if (!f) return { words: {}, deleted: {} };
    let text = f.content;
    if (f.truncated) text = await fetch(f.raw_url, { cache: 'no-store' }).then(r => r.text());
    try {
      const d = JSON.parse(text);
      return { words: d.words || {}, deleted: d.deleted || {} };
    } catch { return { words: {}, deleted: {} }; }
  }

  async function write(token, id, data) {
    await gh('/gists/' + id, token, {
      method: 'PATCH',
      body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify({ app: 'sublingo', v: 1, updated: Date.now(), words: data.words, deleted: data.deleted }) } } })
    });
  }

  /**
   * Một vòng đồng bộ.
   * io = { token, gistId, getLocal: async()=>({words,deleted}), setLocal: async(data)=>{}, setGistId: async(id)=>{} }
   */
  async function sync(io) {
    let id = io.gistId;
    if (!id) { id = await findOrCreate(io.token); await io.setGistId(id); }
    let remote;
    try { remote = await read(io.token, id); }
    catch (e) {
      if (e.status !== 404) throw e;
      id = await findOrCreate(io.token); await io.setGistId(id);
      remote = await read(io.token, id);
    }
    // gộp với dữ liệu máy NGAY trước khi ghi, để không mất thay đổi xảy ra trong lúc chờ mạng
    const local = await io.getLocal();
    const merged = merge(local, remote);
    if (!same(merged, local)) await io.setLocal(merged);
    if (!same(merged, remote)) await write(io.token, id, merged);
    return { count: Object.keys(merged.words).length, gistId: id };
  }

  root.SubLingoSync = { merge, same, sync, wmod, gh, FILE, VIDEO_PREFIX: 'sublingo-video-' };
})(typeof self !== 'undefined' ? self : globalThis);
