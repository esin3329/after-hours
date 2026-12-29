import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// 로컬 Workers 런타임에서 실제 방 서버를 띄워 검사한다.
const PORT = 8799, base = `http://127.0.0.1:${PORT}`; let server;
before(async () => {
  server = spawn('node_modules/.bin/wrangler', ['dev', '--port', PORT, '--ip', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(base + '/health')).ok) return; } catch { /* 준비 중 */ } await new Promise(r => setTimeout(r, 250)); }
  throw new Error('방 서버가 뜨지 않았습니다.');
});
after(() => { try { process.kill(-server.pid); } catch { /* 이미 종료 */ } });

function connect(code, query, origin = base) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/${code}?${new URLSearchParams({ v: 1, ...query })}`, { headers: { Origin: origin } }), got = [], waits = [];
  ws.onmessage = e => { const m = JSON.parse(e.data), i = waits.findIndex(w => w.t === m.t); if (i >= 0) waits.splice(i, 1)[0].ok(m); else got.push(m); };
  const closed = new Promise(ok => { ws.onclose = e => ok(e.code); ws.onerror = () => {}; });
  const next = t => { const i = got.findIndex(m => m.t === t); if (i >= 0) return Promise.resolve(got.splice(i, 1)[0]); return new Promise((ok, no) => { waits.push({ t, ok }); setTimeout(() => no(new Error(`${t} 메시지가 오지 않음`)), 4000).unref(); }); };
  return { ws, got, closed, next, send: m => ws.send(JSON.stringify(m)) };
}
const pause = ms => new Promise(r => setTimeout(r, ms));

test('방을 만들고 네 명까지 들어오며 다섯째는 거절된다', async () => {
  const host = connect('AB2C', { new: '1', name: '방장' }), hi = await host.next('hi'); assert.equal(hi.id, 1); assert.deepEqual(hi.peers, []);
  const all = [host]; for (let i = 2; i <= 4; i++) { const c = connect('AB2C', { name: '아주아주 긴 이름의 동료' }), m = await c.next('hi'); assert.equal(m.id, i); assert.equal(m.peers.length, i - 1); assert.ok(m.peers.find(p => p.host).id === 1); assert.ok([...m.name].length <= 8); assert.equal((await host.next('in')).id, i); all.push(c); }
  assert.equal(await connect('AB2C', {}).closed, 4003); assert.equal(await connect('AB2C', { new: '1' }).closed, 4001);
  // 전체 전달과 지정 전달, 보낸 사람 위조 방지
  all[1].send({ t: 'p', x: 1, from: 9 }); assert.equal((await host.next('p')).from, 2); assert.equal((await all[3].next('p')).from, 2);
  all[1].send({ t: 'take', n: 3, to: 1 }); assert.equal((await host.next('take')).n, 3); await pause(150); assert.ok(!all[2].got.some(m => m.t === 'take'));
  all[1].send({ t: 'out', id: 1 }); await pause(150); assert.ok(!host.got.some(m => m.t === 'out'), '서버 메시지를 흉내 낼 수 없어야 한다');
  // 나간 자리는 다시 쓰인다
  all[2].ws.close(); assert.equal((await host.next('out')).id, 3); const again = connect('AB2C', {}); assert.equal((await again.next('hi')).id, 3);
  // 방장이 나가면 방이 닫힌다
  host.ws.close(); assert.equal(await all[1].closed, 4006); assert.equal(await connect('AB2C', {}).closed, 4004);
});

test('없는 방, 다른 버전, 잘못된 코드와 출처를 거절한다', async () => {
  assert.equal(await connect('ZZZZ', {}).closed, 4004); assert.equal(await connect('ZZZZ', { v: 99, new: '1' }).closed, 4005);
  assert.equal(await connect('oops', { new: '1' }).closed, 1006); assert.equal(await connect('ZZ22', { new: '1' }, 'https://example.com').closed, 1006); assert.equal((await fetch(base + '/ws/ABCD')).status, 426);
});

test('너무 큰 메시지를 보내면 끊는다', async () => { const c = connect('QQ22', { new: '1' }); await c.next('hi'); c.send({ t: 'p', junk: 'x'.repeat(60_000) }); assert.equal(await c.closed, 1009); });

test('정적 파일에 보안 헤더가 붙는다', async () => { const r = await fetch(base + '/'); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /script-src 'self'/); assert.match(r.headers.get('permissions-policy'), /microphone=\(self\)/); });
