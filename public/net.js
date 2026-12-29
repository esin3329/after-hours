// 함께하기 통신. 방 서버와 웹소켓으로 이야기하고, 음성은 참가자끼리 WebRTC로 직접 주고받는다.
import { audio, initAudio, volume } from './shared/audio.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', VERSION = 1;
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), n => LETTERS[n % 32]).join('');
export const cleanCode = s => s.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 4);
const WHY = { 4001: '이미 쓰는 방 코드입니다. 다시 만들어 주세요.', 4003: '방이 가득 찼습니다. 네 명까지 들어갈 수 있습니다.', 4004: '그런 방이 없습니다. 코드를 다시 확인하세요.', 4005: '게임 버전이 다릅니다. 새로고침한 뒤 다시 들어오세요.', 4006: '방장이 나가서 방이 닫혔습니다.' };

export class Net {
  /** @returns {Promise<Net>} 자리를 배정받으면 이행된다. */
  static open({ code, name, create, onMessage, onClose }) {
    return new Promise((ok, no) => {
      const q = new URLSearchParams({ v: VERSION, name, ...(create ? { new: '1' } : {}) }), ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/${code}?${q}`), net = new Net(ws, code, create);
      const late = setTimeout(() => { no(new Error('방 서버가 응답하지 않습니다. 잠시 뒤 다시 해보세요.')); net.close(); }, 9000);
      ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'hi') { clearTimeout(late); net.id = m.id; net.name = m.name; net.peers = m.peers; net.hostId = create ? m.id : m.peers.find(p => p.host)?.id; net.ready = true; ok(net); return; } onMessage(m); };
      ws.onclose = e => { clearTimeout(late); const why = WHY[e.code] ?? (net.ready ? '연결이 끊겼습니다.' : '방 서버에 연결하지 못했습니다.'); if (!net.ready) no(new Error(why)); else if (!net.done) onClose(why); net.done = true; };
    });
  }
  constructor(ws, code, host) { this.ws = ws; this.code = code; this.host = !!host; this.id = 0; }
  send(m, to) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(to ? { ...m, to } : m)); }
  close() { this.done = true; try { this.ws.close(1000); } catch { /* 이미 닫힘 */ } }
}

/** 가까울수록 크게 들리는 음성. 번호가 작은 쪽이 연결을 건다. */
export class Voice {
  constructor(net) { this.net = net; this.peers = new Map(); this.level = 0; }
  async start(ids) {
    initAudio(); this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = audio(); this.meter = ctx.createAnalyser(); this.meter.fftSize = 512; this.buf = new Float32Array(512); this.src = ctx.createMediaStreamSource(this.stream); this.src.connect(this.meter); this.on = true;
    for (const id of ids) this.net.send({ t: 'vc', on: 1 }, id);
  }
  stop() { if (this.on) this.net.send({ t: 'vc', off: 1 }); this.on = false; this.stream?.getTracks().forEach(t => t.stop()); this.src?.disconnect(); for (const id of [...this.peers.keys()]) this.drop(id); this.level = 0; }
  drop(id) { const p = this.peers.get(id); if (!p) return; p.pc.close(); p.gain?.disconnect(); if (p.el) p.el.srcObject = null; this.peers.delete(id); }
  peer(id) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }), p = { pc, wait: [] }; this.peers.set(id, p);
    for (const t of this.stream.getTracks()) pc.addTrack(t, this.stream);
    pc.onicecandidate = e => e.candidate && this.net.send({ t: 'vc', ice: e.candidate.toJSON() }, id);
    pc.ontrack = e => { const ctx = audio(), s = e.streams[0]; p.el = new Audio(); p.el.srcObject = s; p.el.muted = true; p.el.play().catch(() => {}); p.gain = ctx.createGain(); p.gain.gain.value = 0; p.pan = ctx.createStereoPanner(); ctx.createMediaStreamSource(s).connect(p.gain).connect(p.pan).connect(ctx.destination); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.drop(id); }; return p;
  }
  async signal(id, m) {
    if (m.off) return this.drop(id); if (!this.on) return;
    if (m.on) { this.drop(id); if (this.net.id > id) return this.net.send({ t: 'vc', on: 1 }, id); const p = this.peer(id); await p.pc.setLocalDescription(); this.net.send({ t: 'vc', sdp: p.pc.localDescription }, id); return; }
    const p = this.peer(id);
    if (m.sdp) { await p.pc.setRemoteDescription(m.sdp); for (const c of p.wait.splice(0)) await p.pc.addIceCandidate(c); if (m.sdp.type === 'offer') { await p.pc.setLocalDescription(); this.net.send({ t: 'vc', sdp: p.pc.localDescription }, id); } }
    if (m.ice) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.ice).catch(() => {}); else p.wait.push(m.ice); }
  }
  hear(id, v, pan) { const p = this.peers.get(id); if (!p?.gain) return; const at = audio().currentTime; p.gain.gain.setTargetAtTime(v * volume.sfx * 1.2, at, .08); p.pan.pan.setTargetAtTime(pan, at, .08); }
  measure() { if (!this.on) return 0; this.meter.getFloatTimeDomainData(this.buf); let s = 0; for (const x of this.buf) s += x * x; return this.level = Math.max(Math.sqrt(s / this.buf.length), this.level * .85); }
}
