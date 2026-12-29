// 폐장 후 함께하기 서버. 방마다 Durable Object 하나가 최대 네 명의 메시지를 전달한다.
// 게임 규칙은 방장의 브라우저가 계산하고, 서버는 자리 배정과 전달만 맡는다.
import { DurableObject } from 'cloudflare:workers';

const VERSION = 1, SEATS = 4, MAX_BYTES = 48 * 1024, RATE = 120;
const CODE = /^[A-HJ-NP-Z2-9]{4}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url), m = url.pathname.match(/^\/ws\/([^/]+)$/);
    if (url.pathname === '/health') return Response.json({ ok: true, service: 'after-hours', version: VERSION });
    if (!m) return env.ASSETS.fetch(request);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('웹소켓 연결이 필요합니다.', { status: 426 });
    // 다른 사이트가 방문자의 브라우저로 방에 들어오지 못하게 한다.
    let origin; try { origin = new URL(request.headers.get('Origin') ?? '').host; } catch { origin = ''; }
    if (origin !== url.host) return new Response('허용되지 않은 출처입니다.', { status: 403 });
    if (!CODE.test(m[1])) return new Response('방 코드가 올바르지 않습니다.', { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
  },
};

const seat = ws => ws.deserializeAttachment();

export class Room extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.rate = new Map(); }

  // 자리 정보는 소켓에 붙여 두어 Durable Object가 잠들었다 깨어나도 남는다.
  members(except) { return this.ctx.getWebSockets().filter(ws => ws !== except && ws.readyState === WebSocket.OPEN && seat(ws)?.id); }

  async fetch(request) {
    const q = new URL(request.url).searchParams, [client, server] = Object.values(new WebSocketPair()), here = this.members();
    const refuse = (code, why) => { server.accept(); server.close(code, why); return new Response(null, { status: 101, webSocket: client }); };
    if (Number(q.get('v')) !== VERSION) return refuse(4005, 'version');
    const create = q.get('new') === '1';
    if (create && here.length) return refuse(4001, 'taken');
    if (!create && !here.some(ws => seat(ws).host)) return refuse(4004, 'missing');
    if (here.length >= SEATS) return refuse(4003, 'full');

    const used = new Set(here.map(ws => seat(ws).id)), id = [1, 2, 3, 4].find(n => !used.has(n));
    const name = [...(q.get('name') ?? '').replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 8).join('') || `인양꾼 ${id}`;
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id, name, host: create });
    server.send(JSON.stringify({ t: 'hi', id, name, peers: here.map(ws => ({ id: seat(ws).id, name: seat(ws).name, host: seat(ws).host })) }));
    this.relay(server, { t: 'in', id, name });
    return new Response(null, { status: 101, webSocket: client });
  }

  relay(from, message, to) {
    const text = JSON.stringify(message);
    for (const ws of this.members(from)) if (!to || seat(ws).id === to) try { ws.send(text); } catch { /* 닫히는 중 */ }
  }

  webSocketMessage(ws, data) {
    const me = seat(ws); if (!me) return;
    if (typeof data !== 'string' || data.length > MAX_BYTES) return ws.close(1009, 'size');
    const now = Date.now(), r = this.rate.get(me.id);
    if (!r || now - r.at > 1000) this.rate.set(me.id, { at: now, n: 1 }); else if (++r.n > RATE) return r.n > RATE * 5 ? ws.close(1008, 'rate') : undefined;
    let m; try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.t !== 'string' || ['hi', 'in', 'out'].includes(m.t)) return;
    const to = Number.isInteger(m.to) ? m.to : 0; delete m.to;
    this.relay(ws, { ...m, from: me.id }, to);
  }

  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* 이미 닫힘 */ } this.left(ws); }
  webSocketError(ws) { this.left(ws); }
  left(ws) {
    const me = seat(ws); if (!me) return;
    ws.serializeAttachment(null); this.rate.delete(me.id); this.relay(ws, { t: 'out', id: me.id });
    // 규칙을 계산하던 방장이 나가면 방을 닫는다.
    if (me.host) for (const other of this.members(ws)) try { other.close(4006, 'host left'); } catch { /* 이미 닫힘 */ }
  }
}
