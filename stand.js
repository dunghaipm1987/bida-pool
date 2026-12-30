// Khán đài: người ngoài xem một trận mà chủ phòng cho xem. Người xem không đọc phòng thật (trong đó có chat và lời chào gọi thoại),
// chỉ đọc nhánh tv/ do máy ngồi chỗ nhỏ nhất phát ra, trễ vài giây để không mách nước kịp.
const NOW = { '.sv': 'timestamp' }, sleep = ms => new Promise(r => setTimeout(r, ms));
export const SHOW = { delay: 5000, aim: 800, beat: 30000, stale: 75000, seats: 8, heart: 2500, look: 2000 };
const isMark = k => k === 'rack' || k === 'after';

// ---- Máy phát, nằm trong Room của người chơi ----
export class Cast {
  constructor(room) { this.room = room; this.on = this.off = false; this.next = 0; this.line = Promise.resolve(); this.aims = {}; this.aimAt = 0; this.state = ''; this.told = ''; this.seen = 0; }
  put(p, v) { return this.room.data.put(`tv/${this.room.id}/${p}`, v); }
  plan(f) { const at = Date.now() + SHOW.delay; this.line = this.line.then(async () => { await sleep(Math.max(0, at - Date.now())); if (!this.off) await f(); }).catch(() => {}); }
  async sure(p, v) { for (let i = 0; i < 6 && !this.off; i++) { try { await this.put(p, v); return; } catch (e) { if (e.denied) return; await sleep(600 * (i + 1)); } } }
  row() { const { room } = this, me = room.slots[room.seat], names = room.slots.map(o => o ? o.name : 'Máy'), vs = room.size === 4 ? `${names[0]}, ${names[2]} đấu ${names[1]}, ${names[3]}` : names.join(' đấu '); return room.data.put('hall/tv/' + room.id, { host: me.uid, vs: vs.slice(0, 80), label: String(room.info.label || '').slice(0, 80), n: room.size, fans: this.seen, t: NOW }).catch(() => {}); }
  // Gọi mỗi khi phòng có tin mới. log: [[số thứ tự, {by, d}]] đã xếp theo thứ tự
  feed(t, log) {
    const { room } = this, first = room.slots.findIndex(o => o && !room.gone[o.uid]); if (this.off || first !== room.seat || !log.length) return;
    if (!this.on) {
      this.on = true; const last = log.findLastIndex(([, v]) => isMark(JSON.parse(v.d).k)); this.next = log[Math.max(0, last)][0];
      const o = room.info, info = JSON.stringify({ n: room.size, set: o.set, slots: room.slots.map((s, p) => s && { uid: 's' + p, name: s.name, elo: s.elo, gear: s.gear }) }); this.sure('info', info); this.row(); this.timer = setInterval(() => this.row(), 45000);
    }
    for (const [n, v] of log) if (n === this.next) { this.next++; const { h: _, ...m } = JSON.parse(v.d), d = JSON.stringify(m); this.plan(() => isMark(m.k) ? this.sure('log', { [n]: d }) : this.sure('log/' + n, d)); }   // tới mỗi mốc thì bỏ các cú cũ, người vào sau khỏi tải cả trận
    for (const u in t.aim || {}) if (t.aim[u] !== this.aims[u]) { this.aims[u] = t.aim[u]; if (Date.now() - this.aimAt < SHOW.aim) continue; this.aimAt = Date.now(); const a = t.aim[u]; this.plan(() => this.put('aim', a).catch(() => {})); }
    const by = o => Object.fromEntries(room.slots.flatMap((s, p) => s && o?.[s.uid] ? [['s' + p, o[s.uid]]] : [])), state = JSON.stringify({ gone: by(t.gone), gear: by(t.gear), stop: t.stop || null }); if (state !== this.state) { this.state = state; this.plan(() => this.sure('state', state)); }
    const f = room.fanN + ',' + room.hearts; if (f !== this.told) { this.told = f; this.put('fans', f).catch(() => {}); if (room.fanN !== this.seen) { this.seen = room.fanN; this.row(); } }
  }
  async close() { if (this.off) return; this.off = true; clearInterval(this.timer); if (this.on) await Promise.all([this.room.data.del('hall/tv/' + this.room.id).catch(() => {}), this.room.data.del('tv/' + this.room.id).catch(() => {})]); }
}
// Đếm người đang xem và số tim mới, từ nhánh fans của phòng
export class Crowd {
  constructor() { this.had = {}; this.n = 0; this.hearts = 0; this.first = true; }
  read(fans, now) {
    let n = 0, more = 0; const had = {}; for (const f of Object.values(fans || {})) { if (!f?.uid) continue; if (now - f.t < SHOW.stale) n++; const old = this.had[f.uid] ?? 0; more += this.first ? 0 : Math.max(0, f.h - old); had[f.uid] = Math.max(f.h, 0); }
    this.had = had; this.first = false; const moved = n !== this.n || more > 0; this.n = n; this.hearts += more; return moved ? more : -1;
  }
}

// ---- Chỗ xem: cùng cách gọi như Room để màn chơi dùng chung, nhưng không gửi được gì vào trận ----
export class Stand {
  static async enter(data, id, me) {
    for (let k = 0; k < SHOW.seats; k++) try { await data.put(`rooms/${id}/fans/${k}`, { uid: me, t: NOW, h: 0 }); return new Stand(data, id, me, k); } catch (e) { if (!e.denied) throw e; }
    throw new Error(`Trận vừa kết thúc, hoặc đã đủ ${SHOW.seats} người xem.`);
  }
  constructor(data, id, me, k) { Object.assign(this, { data, id, me, k, fan: true, on: {}, seat: -1, queue: [], out: [], past: null, last: -1, slots: [], gone: {}, gears: {}, stopped: null, info: null, linked: true, closed: false, begun: false, fanN: 0, hearts: 0, h: 0, sent: 0, mine: 0, sentAt: Date.now(), stateText: '', aimText: '', fansText: '' }); }
  get size() { return this.info?.n || 2; }
  get next() { return this.last + 1; }
  goneSeats() { return this.slots.flatMap((o, p) => o && this.gone[o.uid] ? [p] : []); }
  awayOf() { return 0; } away() { return 0; }
  start() {
    this.watcher = this.data.watch('tv/' + this.id, t => this.read(t), (ok, err) => { this.linked = ok; if (err?.gone) { this.end(err.message); return; } if (!ok) this.look(); this.on.link?.(ok); });
    this.beat = setInterval(() => this.tell(), SHOW.beat);
  }
  // Mất đường xem: hỏi thẳng máy chủ xem trận còn không
  async look() {
    if (this.looking || this.closed) return; this.looking = true;
    for (let i = 0; i < 8 && !this.closed; i++) { await sleep(SHOW.look); if (this.closed) break; try { const v = await this.data.get(`tv/${this.id}/info`); if (v) break; if (i < 7) continue; this.end('Trận đã kết thúc.'); } catch (e) { if (e.denied || e.gone) this.end(e.gone ? e.message : 'Trận đã kết thúc.'); else i--; } }
    this.looking = false;
  }
  read(t) {
    if (this.closed) return; if (!t?.info) { if (this.info) this.look(); return; }
    if (!this.info) { this.info = JSON.parse(t.info); this.slots = this.info.slots; while (this.slots.length < this.info.n) this.slots.push(null); }
    if (t.state && t.state !== this.stateText) { this.stateText = t.state; const s = JSON.parse(t.state); this.gone = s.gone || {}; this.gears = s.gear || {}; this.stopped = s.stop; this.on.gear?.(); }
    const log = Object.entries(t.log || {}).filter(([, d]) => d).map(([k, d]) => [+k, d]).sort((a, b) => a[0] - b[0]), fresh = !this.past; if (fresh) this.past = [];
    for (const [n, d] of log) if (n > this.last) { this.last = n; (fresh ? this.past : this.queue).push(JSON.parse(d)); }
    if (t.aim && t.aim !== this.aimText) { this.aimText = t.aim; const [angle, side, top, elev, x, y, jump] = t.aim.split(',').map(Number); this.on.aim?.({ angle, side, top, elev, x, y, jump: !!jump }); }
    if (!this.begun) { this.begun = true; this.on.join?.(); }
    if (t.fans && t.fans !== this.fansText) { const first = !this.fansText; this.fansText = t.fans; const [n, all] = t.fans.split(',').map(Number), more = first ? 0 : Math.max(0, all - this.hearts), own = Math.min(more, this.mine); this.mine -= own; this.fanN = n; this.hearts = Math.max(this.hearts, all); this.on.fans?.(n, this.hearts, more - own); }
    this.on.log?.();
  }
  heart() { this.h++; this.mine++; if (!this.wait) this.wait = setTimeout(() => { this.wait = null; this.tell(); }, Math.max(300, SHOW.heart - (Date.now() - this.sentAt))); }
  async tell() { if (this.closed || Date.now() - this.sentAt < 1800) return; this.sentAt = Date.now(); try { await this.data.put(`rooms/${this.id}/fans/${this.k}`, { uid: this.me, t: NOW, h: this.h }); } catch (e) { if (e.denied) this.look(); } }
  end(why) { if (this.closed) return; this.stop(); this.on.end?.(why); }
  stop() { this.closed = true; clearInterval(this.beat); clearTimeout(this.wait); this.watcher?.stop(); }
  async leave() { this.stop(); await this.data.del(`rooms/${this.id}/fans/${this.k}`).catch(() => {}); } quit() { return this.leave(); }
  send() {} aim() {} wipe() {} voice() { return Promise.resolve(); } gear() { return Promise.resolve(); } drop() {} halt() {}
}
