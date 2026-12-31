// Nối mạng qua Firebase bằng REST và EventSource, không dùng thư viện ngoài. File này không đụng tới giao diện.
import { Cast, Crowd } from './stand.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const LINK = { config: null };   // {apiKey, databaseURL, site, token?, account?}: hai mục cuối chỉ để thử với máy chủ giả
const TOKEN = 'https://securetoken.googleapis.com/v1/token', ACCOUNT = 'https://identitytoolkit.googleapis.com/v1';
export const ready = () => !!(LINK.config?.apiKey && LINK.config.databaseURL && LINK.config.site);
// Mạng điện thoại chập chờn có thể treo một yêu cầu mãi mãi, nên yêu cầu nào cũng có hạn; quá hạn thì báo lỗi để nơi gọi gửi lại.
export const TIME = { ask: 10000, aim: 3000, quiet: 50000 };   // quiet: Firebase báo còn sống mỗi 30 giây, lâu hơn thế là đường nhận tin đã chết
const ask = (url, o = {}, ms = TIME.ask) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return fetch(url, { ...o, signal: c.signal }); };
const NOW = { '.sv': 'timestamp' };
export const randomId = (n, set = 'abcdefghjkmnpqrstuvwxyz23456789') => { const a = crypto.getRandomValues(new Uint8Array(n)); return Array.from(a, v => set[v % set.length]).join(''); };

// Bản chơi trên web nằm cùng tên miền với trang đăng nhập nên hỏi Google ngay tại chỗ: cửa sổ Google tự đóng khi xong, không cần đối chiếu số.
let google = null; const SDK = 'https://www.gstatic.com/firebasejs/12.0.0/';
export const canPopup = () => !!(globalThis.BIDA_WEB && LINK.config?.authDomain && !LINK.config.token);
export const prime = () => google ||= (async () => {   // tải sẵn: trình duyệt chỉ cho mở cửa sổ ngay lúc người chơi bấm nút
  const [{ initializeApp }, m] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js')]), { apiKey, authDomain } = LINK.config, auth = m.initializeAuth(initializeApp({ apiKey, authDomain }), { persistence: m.inMemoryPersistence, popupRedirectResolver: m.browserPopupRedirectResolver }), who = new m.GoogleAuthProvider(); who.setCustomParameters({ prompt: 'select_account' }); auth.languageCode = 'vi';
  return () => m.signInWithPopup(auth, who).then(r => r.user.refreshToken);
})().catch(e => { google = null; throw e; });

// ---- Tài khoản ----
export class Account {
  constructor(saved, keep) { this.refresh = saved?.refresh || null; this.uid = saved?.uid || null; this.keep = keep; this.id = null; this.until = 0; this.skew = 0; this.busy = null; }
  get in() { return !!this.refresh; }
  save() { this.keep(this.refresh ? { refresh: this.refresh, uid: this.uid } : null); }
  async token(force = false) {
    if (!this.refresh) throw new Error('Chưa đăng nhập'); if (!force && this.id && Date.now() < this.until) return this.id;
    return this.busy ||= (async () => {
      try {
        const r = await ask(`${LINK.config.token || TOKEN}?key=${LINK.config.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: this.refresh }) }), d = await r.json();
        if (!r.ok) { if (r.status === 400 || r.status === 403) { this.out(); throw Object.assign(new Error('Phiên đăng nhập đã hết, hãy đăng nhập lại'), { gone: true }); } throw new Error('Máy chủ đăng nhập đang bận'); }
        this.id = d.id_token; this.refresh = d.refresh_token; this.uid = d.user_id; this.until = Date.now() + (+d.expires_in - 300) * 1000; this.save(); return this.id;
      } finally { this.busy = null; }
    })();
  }
  out() { this.refresh = this.id = this.uid = null; this.save(); }
  now() { return Date.now() + this.skew; }
  async popup(show) {
    try { this.refresh = await show(); } catch (e) { throw new Error({ 'auth/popup-blocked': 'Trình duyệt đang chặn cửa sổ bật lên. Hãy cho phép rồi bấm lại.', 'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ Google. Bấm lại để đăng nhập.', 'auth/cancelled-popup-request': 'Bạn đã đóng cửa sổ Google. Bấm lại để đăng nhập.' }[e.code] || 'Chưa đăng nhập được. Kiểm tra mạng rồi thử lại.'); }
    await this.token(true); return true;
  }
  // Đăng nhập: mở trang web bằng trình duyệt thật (Google chặn đăng nhập bên trong app), rồi chờ trang đó gửi phiên về qua một ô dùng một lần
  async login(open, onCode, alive) {
    const id = randomId(40), check = String(crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000); onCode(check); open(`${LINK.config.site}/login.html#${id}.${check}${globalThis.App ? '.a' : ''}`);
    for (let i = 0; i < 90 && alive(); i++) {
      await sleep(2000); if (!alive()) return false; let d = null; try { const r = await ask(`${LINK.config.databaseURL}/handoff/${id}.json`); if (r.ok) d = await r.json(); } catch { continue; }
      if (d?.r) { fetch(`${LINK.config.databaseURL}/handoff/${id}.json`, { method: 'DELETE' }).catch(() => {}); this.refresh = d.r; await this.token(true); return true; }
    }
    return false;
  }
  async remove() { const r = await ask(`${LINK.config.account || ACCOUNT}/accounts:delete?key=${LINK.config.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: await this.token(true) }) }); if (!r.ok) throw new Error('Chưa xóa được tài khoản, hãy đăng nhập lại rồi thử'); this.out(); }
}

// ---- Cơ sở dữ liệu ----
export class Data {
  constructor(acc) { this.acc = acc; }
  async url(path, force, q) { return `${LINK.config.databaseURL}/${path}.json?auth=${await this.acc.token(force)}${q ? '&' + q : ''}`; }
  async req(method, path, body, ms, q) {
    for (let i = 0; ; i++) {
      const r = await ask(await this.url(path, i > 0, q), { method, body: body === undefined ? undefined : JSON.stringify(body) }, ms);
      if (r.ok) return r.json(); if (r.status === 401 && !i) continue;   // vé hết hạn: xin vé mới rồi thử lại một lần
      throw Object.assign(new Error(r.status === 401 || r.status === 403 ? 'Không được phép' : 'Máy chủ báo lỗi ' + r.status), { denied: r.status === 401 || r.status === 403 });
    }
  }
  get(p, q) { return this.req('GET', p, undefined, undefined, q); } put(p, v, ms) { return this.req('PUT', p, v, ms); } patch(p, v) { return this.req('PATCH', p, v); } del(p) { return this.req('DELETE', p); }
  // Lúc trang đang đóng: không chờ xin vé mới, gửi kèm keepalive để trình duyệt gửi nốt khi đã tắt
  bye(path) { const t = this.acc.id; if (!t || Date.now() > (this.acc.until || 0)) return; try { fetch(`${LINK.config.databaseURL}/${path}.json?auth=${t}`, { method: 'PUT', body: JSON.stringify(NOW), keepalive: true }).catch(() => {}); } catch { /* trang đã đóng hẳn */ } }
  async stamp(path, more) { const a = Date.now(), r = await this.put(path, more ? { ...more, t: NOW } : NOW), b = Date.now(), t = more ? r?.t : r; if (typeof t === 'number') this.acc.skew = t - (a + b) / 2; }
  // Theo dõi một nhánh: giữ bản sao và gọi lại mỗi khi đổi. Đứt mạng thì tự nối lại với vé mới.
  watch(path, onChange, onLink = () => {}) {
    const w = { tree: null, off: false, es: null }; let wait = 1000, timer = null, heard = Date.now();
    const set = (p, v, merge) => {
      const keys = p.split('/').filter(Boolean); if (merge) { for (const k in v) set(p + '/' + k, v[k]); return; }
      if (!keys.length) { w.tree = v; return; } let o = w.tree = w.tree && typeof w.tree === 'object' ? w.tree : {}; for (const k of keys.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === 'object' ? o[k] : {};
      if (v === null) delete o[keys.at(-1)]; else o[keys.at(-1)] = v;
    };
    const again = err => { w.es?.close(); w.es = null; if (w.off || timer) return; onLink(false, err); timer = setTimeout(() => { timer = null; start(); }, wait); wait = Math.min(10000, wait * 1.7); };
    const start = async () => {
      let u; try { u = await this.url(path, wait > 1000); } catch (e) { if (e.gone) { w.off = true; onLink(false, e); return; } again(e); return; } if (w.off) return;
      heard = Date.now(); const es = w.es = new EventSource(u), take = merge => e => { heard = Date.now(); const d = JSON.parse(e.data); set(d.path, d.data, merge); wait = 1000; onLink(true); onChange(w.tree); };
      es.addEventListener('keep-alive', () => heard = Date.now()); es.addEventListener('put', take(false)); es.addEventListener('patch', take(true)); es.addEventListener('cancel', () => again(Object.assign(new Error('Không được phép'), { denied: true }))); es.addEventListener('auth_revoked', () => again()); es.onerror = () => { if (w.es === es) again(); };
    };
    const guard = setInterval(() => { if (w.es && Date.now() - heard > TIME.quiet) again(); }, Math.min(5000, TIME.quiet / 4));
    start(); w.stop = () => { w.off = true; clearInterval(guard); clearTimeout(timer); w.es?.close(); }; w.kick = () => { if (!w.off && !w.es && !timer) start(); }; return w;
  }
}

// ---- Phòng đấu ----
// Nhật ký phòng chỉ ghi nối tiếp, mỗi mục một số thứ tự. Ai đánh thì người đó ghi; máy bên kia mô phỏng lại đúng cú đó bằng cùng lõi vật lý.
// Phòng 2 người có guest; phòng 3, 4 người (info.n) thêm chỗ g2, g3. Rời giữa trận thì ghi vào gone chứ không xóa phòng, để người khác đánh tiếp.
export const SEATS = ['info', 'guest', 'g2', 'g3'];
export class Room {
  constructor(data, id, me, hooks) { this.data = data; this.id = id; this.me = me; this.on = hooks; this.next = 0; this.queue = []; this.out = []; this.sending = false; this.info = null; this.guest = null; this.linked = true; this.closed = false; this.aimText = ''; this.aimAt = 0; this.first = true; this.slots = []; this.gone = {}; this.stopped = null; this.begun = false; this.eye = null; this.gears = {}; this.heard = {}; this.slot = 0; this.crowd = new Crowd(); this.cast = null; this.films = new Set(); this.filming = false; this.filmAt = 0; }
  // Mỗi tài khoản 30 giây mới được tạo một phòng: máy chủ chỉ nhận phòng có mã vừa ghi trong made
  static async open(data, me, info, id = randomId(10)) { await data.put('made/' + me, { rid: id, t: NOW }).catch(e => { throw e.denied ? Object.assign(new Error('Bạn vừa tạo phòng xong, chờ khoảng 30 giây rồi tạo phòng mới.'), { denied: true }) : e; }); await data.put(`rooms/${id}/info`, { ...info, host: me, t: NOW }); data.put('ends/' + id, NOW).catch(() => {}); return id; }
  get fanN() { return this.crowd.n; } get hearts() { return this.crowd.hearts; }
  static VER = 4;   // bản cũ hơn mức phòng yêu cầu (info.v) thì máy chủ không cho vào, vì không biết giữ luật chung của phòng
  get size() { return this.info?.n || 2; }
  get seat() { return this.info?.host === this.me ? 0 : this.size < 3 ? 1 : this.slots.findIndex(o => o?.uid === this.me); }
  get full() { return this.slots.every(Boolean); }
  goneSeats() { return this.slots.flatMap((o, p) => o && this.gone[o.uid] ? [p] : []); }
  byeOf(uid) { const b = this.byes?.[uid]; return !!b && b > (this.seenAll?.[uid] || 0); }   // đã đóng trò chơi và chưa mở lại
  bye() { if (!this.closed && this.seat >= 0 && (this.guest || this.size > 2)) this.data.bye(`rooms/${this.id}/bye/${this.me}`); }
  awayOf(uid) { const t = this.seenAll?.[uid]; return t ? Math.max(0, this.data.acc.now() - t) / 1000 : 0; }
  get peer() { return this.seat ? this.info?.host : this.guest?.uid; }
  start() {
    this.watcher = this.data.watch('rooms/' + this.id, t => this.read(t), (ok, err) => { this.linked = ok; if (err?.denied) this.fails = (this.fails || 0) + 1; else if (ok) this.fails = 0; if (this.fails > 2) this.end('Phòng đã đóng'); this.on.link?.(ok); });
    this.beat = setInterval(() => this.pulse(), 20000); this.pulse();
  }
  // Mỗi 20 giây báo mình còn đây; 5 phút một lần ghi giờ vào ends để người vào sảnh sau biết phòng nào đã bỏ hoang (10 phút không ai) mà dọn
  pulse() { if (this.closed || this.seat < 0) return; this.data.stamp(`rooms/${this.id}/seen/${this.me}`).catch(() => {}); if ((this.beats = (this.beats || 0) + 1) % 15 === 1) this.data.put('ends/' + this.id, NOW).catch(() => {}); }
  read(t) {
    if (this.closed) return; if (!t) { if (this.info) this.end('Phòng đã đóng'); return; } if (!t.info) return;
    const had = this.guest; this.info = t.info; this.guest = t.guest || null; this.seen = t.seen?.[this.peer] || 0; if (!had && this.guest) this.pulse();
    this.slots = [{ ...t.info, uid: t.info.host }, t.guest || null, t.g2 || null, t.g3 || null].slice(0, this.size); this.gone = t.gone || {}; this.seenAll = t.seen || {}; this.byes = t.bye || {}; this.stopped = t.stop || null;
    const log = t.log ? Object.entries(t.log).filter(([, v]) => v).map(([k, v]) => [+k, v]).sort((a, b) => a[0] - b[0]) : [];
    const fresh = this.first; if (this.first) { this.first = false; this.past = log.map(([, v]) => ({ by: v.by, ...JSON.parse(v.d) })); this.next = log.length; }
    else for (const [n, v] of log) if (n === this.next) { this.next++; if (this.out[0]?.n === n && v.by === this.me) continue; this.queue.push({ by: v.by, ...JSON.parse(v.d) }); }
    if (JSON.stringify(t.gear || {}) !== JSON.stringify(this.gears)) { this.gears = structuredClone(t.gear || {}); this.on.gear?.(); }
    this.readChat(t.chat || {}, fresh);
    if (t.info.tv) { const more = this.crowd.read(t.fans, this.data.acc.now()); if (more >= 0) this.on.fans?.(this.fanN, this.hearts, more); if (this.seat >= 0) (this.cast ||= new Cast(this)).feed(t, log); }
    const calls = JSON.stringify(t.voice || {}); if (calls !== this.voiceText) { this.voiceText = calls; this.on.voice?.(JSON.parse(calls)); }
    this.films = new Set(Object.keys(t.aim || {}).filter(u => String(t.aim[u]).endsWith(',film'))); if (fresh && this.films.has(this.me)) this.filming = true;
    const a = t.aim?.[this.eye || this.peer]; if (a && a !== this.peerAim) { this.peerAim = a; const [angle, side, top, elev, x, y, jump] = a.split(',').map(Number); this.on.aim?.({ angle, side, top, elev, x, y, jump: !!jump }); }
    if (this.size > 2) { if (!this.begun && (this.full || log.length) && this.seat >= 0) { this.begun = true; this.on.join?.(); } } else if (!had && this.guest) this.on.join?.(); this.on.log?.();
  }
  // Chat: mỗi người có 10 ô xoay vòng, ghi đè ô cũ nhất, nên phòng không phình ra. Tin mới nhận ra nhờ giờ của máy chủ.
  readChat(c, fresh) {
    const got = []; for (const by in c) for (const k in c[by]) { const v = c[by][k], id = by + '/' + k; if (!v || this.heard[id] === v.t) continue; this.heard[id] = v.t; if (by === this.me) { if (fresh) got.push({ by, t: v.t, d: v.d, mine: true }); } else got.push({ by, t: v.t, d: v.d }); }
    if (!got.length) return; got.sort((a, b) => a.t - b.t); if (fresh) { this.slot = got.filter(m => m.mine).length % 10; this.oldChat = got; } else got.forEach(m => this.on.chat?.(m));
  }
  chat(d) { const k = this.slot; this.slot = (k + 1) % 10; return this.data.put(`rooms/${this.id}/chat/${this.me}/${k}`, { d, t: NOW }); }
  wipe() { return this.data.del(`rooms/${this.id}/chat/${this.me}`).catch(() => {}); }   // hết trận thì xóa hết tin của mình trên máy chủ
  voice(path, v) { const at = `rooms/${this.id}/voice/${this.me}${path ? '/' + path : ''}`; return v === undefined ? this.data.del(at) : this.data.put(at, v); }   // lời chào để hai máy gọi thoại tìm thấy nhau
  gear(text) { return this.data.put(`rooms/${this.id}/gear/${this.me}`, text); }
  send(msg) { this.out.push({ msg }); this.flush(); }
  async flush() {
    if (this.sending || this.closed) return; this.sending = true; let wait = 700;
    while (this.out.length && !this.closed) {
      const e = this.out[0]; if (e.n === undefined) e.n = this.next;
      try { await this.data.put(`rooms/${this.id}/log/${e.n}`, { by: this.me, d: JSON.stringify(e.msg) }); this.next = Math.max(this.next, e.n + 1); this.out.shift(); wait = 700; }
      catch (err) {
        if (err.denied) { const v = await this.data.get(`rooms/${this.id}/log/${e.n}`).catch(() => undefined); if (v?.by === this.me && v.d === JSON.stringify(e.msg)) { this.next = Math.max(this.next, e.n + 1); this.out.shift(); continue; } if (v && this.size > 2) { while (this.next <= e.n && !this.closed) await sleep(60); e.n = undefined; continue; } if (v) { this.out.shift(); this.on.clash?.(e.msg); continue; } }   // đã ghi rồi mà mất hồi âm, hoặc bên kia ghi trước
        await sleep(wait); wait = Math.min(8000, wait * 1.6);
      }
    }
    this.sending = false;
  }
  aim(a) { const text = [a.angle.toFixed(4), a.side.toFixed(2), a.top.toFixed(2), a.elev.toFixed(3), a.x.toFixed(4), a.y.toFixed(4), +a.jump].join(); if (text === this.aimText || Date.now() - this.aimAt < 300 || this.closed) return; this.aimText = text; this.aimAt = Date.now(); this.data.put(`rooms/${this.id}/aim/${this.me}`, text, TIME.aim).catch(() => {}); }
  // Báo cho phòng biết mình đang xem lại, ghi ghép vào dòng ngắm để bản cũ vẫn đọc được
  film(on) { if (this.closed || on === this.filming || Date.now() - this.filmAt < 900) return; this.filming = on; this.filmAt = Date.now(); this.data.put(`rooms/${this.id}/aim/${this.me}`, (this.aimText || '0,0,0,0,0,0,0') + (on ? ',film' : ''), TIME.aim).catch(() => { this.filming = !on; }); }
  away() { return this.seen ? Math.max(0, this.data.acc.now() - this.seen) / 1000 : 0; }   // số giây chưa thấy bên kia
  end(why) { if (this.closed) return; this.stop(); this.on.end?.(why); }
  stop() { this.closed = true; clearInterval(this.beat); this.watcher?.stop(); this.cast?.close(); }
  // Riêng phòng 3, 4 người: đổi chỗ khi còn chờ, rời phòng, cho máy thay người mất mạng, dừng trận
  async sit(slot, person) { await this.data.put(`rooms/${this.id}/${SEATS[slot]}`, person); }
  async quit() { this.wipe(); if (this.voiceText?.includes(this.me)) this.voice('').catch(() => {}); const mine = SEATS[this.seat], at = 'rooms/' + this.id, others = this.slots.some((o, p) => o && o.uid !== this.me && !this.gone[o.uid]), host = !this.seat; this.stop(); if (this.begun ? !others : host) await this.data.del(at).catch(() => {}); else if (!this.begun) await this.data.del(`${at}/${mine}`).catch(() => {}); else try { await this.data.put(`${at}/gone/${this.me}`, NOW); const r = await this.data.get(at); if (r && [r.info?.host, r.guest?.uid, r.g2?.uid, r.g3?.uid].every(u => !u || r.gone?.[u])) await this.data.del(at); } catch { /* phòng đã xóa rồi */ } }
  drop(uid) { this.data.put(`rooms/${this.id}/gone/${uid}`, NOW).catch(() => {}); }
  halt(text) { this.data.put(`rooms/${this.id}/stop`, text).catch(() => {}); }
  async leave() { const last = this.out.map(o => o.msg); this.stop(); void last; await this.data.del('rooms/' + this.id).catch(() => {}); }
}
