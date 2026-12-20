export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/ws") {
      const code = (u.searchParams.get("room") || "").toUpperCase().slice(0, 4);
      return env.ROOM.get(env.ROOM.idFromName(code)).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

const send = (p, m) => { try { p.ws.send(JSON.stringify(m)); } catch (e) {} };
// Damage range per gun, decided on the server so it can't be faked.
const DMG = { smg: [6, 9], ar: [10, 14], shotgun: [25, 35], sniper: [40, 50] };
const MAX = 12; // max players per room

export class Room {
  constructor() { this.players = new Map(); this.on = false; this.n = 0; }
  all() { return [...this.players.values()]; }
  hostId() { return this.players.keys().next().value; }
  list() {
    const list = this.all().map((q) => ({ id: q.id, name: q.name, alive: q.alive }));
    const host = this.hostId();
    this.all().forEach((q) => send(q, { t: "list", list, host }));
  }
  // Ends the round when one player (or nobody) is left standing, then resets everyone for the next round.
  check() {
    const a = this.all().filter((x) => x.alive);
    if (this.on && a.length <= 1) {
      if (a[0]) send(a[0], { t: "over", win: true });
      this.on = false;
      this.all().forEach((q) => { q.hp = 100; q.alive = true; });
    }
  }
  async fetch() {
    const [c, s] = Object.values(new WebSocketPair());
    s.accept();
    const id = crypto.randomUUID();
    const p = { id, ws: s, hp: 100, alive: true, last: 0, name: "Player" + ++this.n };
    if (this.on || this.players.size >= MAX) {
      send(p, { t: this.on ? "busy" : "full" });
      try { s.close(1000, "closed"); } catch (e) {}
      return new Response(null, { status: 101, webSocket: c });
    }
    this.players.set(id, p);
    send(p, { t: "you", id });
    this.list();

    s.addEventListener("message", (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "name") { p.name = String(m.name || p.name).slice(0, 10); this.list(); }
      if (m.t === "start" && id === this.hostId() && this.players.size > 1 && !this.on) {
        this.on = true;
        this.all().forEach((q) => { q.hp = 100; q.alive = true; send(q, { t: "start" }); });
        this.list();
      }
      if (m.t === "hit" && this.on && p.alive) {
        const now = Date.now();
        if (now - p.last < 120) return; // basic spam guard
        p.last = now;
        const q = this.players.get(m.target);
        if (!q || q === p || !q.alive) return;
        const [a, b] = DMG[m.gun] || DMG.ar;
        const d = a + Math.floor(Math.random() * (b - a + 1));
        q.hp = Math.max(0, q.hp - d);
        send(p, { t: "dmg", d });
        send(q, { t: "hp", hp: q.hp });
        if (q.hp <= 0) {
          q.alive = false;
          send(p, { t: "kill" });
          send(q, { t: "over", win: false });
          this.all().forEach((x) => send(x, { t: "out", name: q.name }));
          this.check();
          this.list();
        }
      }
    });
    s.addEventListener("close", () => {
      if (!this.players.delete(id)) return;
      this.check();
      this.list();
    });
    return new Response(null, { status: 101, webSocket: c });
  }
}
