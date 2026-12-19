import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Miniflare} from 'miniflare';

const source = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:8090';
const owner = 'h'.repeat(32);
const guest = 'g'.repeat(32);
const body = 'x'.repeat(48);
const id = n => String(n).padStart(24, '0');
const request = n => ({type: 'request', id: id(n), body});
const state = seq => ({type: 'state', seq, id: id(seq), body});
const url = name => 'http://localhost/booth/booth_' + name.repeat(24);

function runtime(t, script = source) {
  const mf = new Miniflare({
    script, modules: true, compatibilityDate: '2026-03-01', host: '127.0.0.1', port: 0,
    bindings: {BOOTH_ORIGINS: origin},
    durableObjects: {ROOMS: {className: 'PartyRoom', useSQLite: true}},
  });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) if (socket.readyState === 1) socket.close();
    await mf.dispose();
  });
  async function open(name, role, key, create = false) {
    const response = await mf.dispatchFetch(url(name), {headers: {Origin: origin, Upgrade: 'websocket'}});
    assert.equal(response.status, 101);
    const socket = response.webSocket;
    sockets.push(socket);
    // Buffer messages that arrive together, such as ready and replay.
    const inbox = new ReadableStream({
      start(controller) {
        socket.addEventListener('message', event => controller.enqueue(JSON.parse(event.data)));
        socket.addEventListener('close', event => controller.enqueue({closed: event.code}));
      }
    }).getReader();
    socket.accept();
    const send = frame => socket.send(JSON.stringify(frame));
    send({type: 'hello', role, key, create});
    return {
      send,
      async guestReady() {
        const frame = (await inbox.read()).value;
        assert.match(frame.actor, /^[a-f0-9]{16}$/);
        assert.deepEqual(frame, {type: 'ready', actor: frame.actor});
        return frame.actor;
      },
      async expect(frame) { assert.deepEqual((await inbox.read()).value, frame); },
    };
  }
  return {mf, open};
}

test('room ownership, origin, isolation and closure', {timeout: 15000}, async t => {
  const {mf, open} = runtime(t);
  const denied = await mf.dispatchFetch(url('a'), {headers: {Origin: 'https://example.org', Upgrade: 'websocket'}});
  assert.equal(denied.status, 403);
  const host = await open('a', 'host', owner, true);
  await host.expect({type: 'ready'});
  const stranger = await open('a', 'host', guest, true);
  await stranger.expect({closed: 4003});
  const missing = await open('b', 'guest', guest);
  await missing.expect({closed: 4004});
  const other = await open('b', 'host', owner, true);
  await other.expect({type: 'ready'});
  const phone = await open('a', 'guest', guest);
  const actor = await phone.guestReady();
  phone.send({...request(1), actor: '0'.repeat(16)});
  await host.expect({...request(1), actor});
  const otherPhone = await open('b', 'guest', guest);
  const otherActor = await otherPhone.guestReady();
  assert.notEqual(otherActor, actor);
  otherPhone.send(request(2));
  await other.expect({...request(2), actor: otherActor});
  await otherPhone.expect({type: 'stored', id: id(2)});
  otherPhone.send(state(1));
  await otherPhone.expect({closed: 1008});
  host.send({...state(1), closed: true});
  await phone.expect({type: 'stored', id: id(1)});
  await phone.expect({type: 'state', body});
  await phone.expect({closed: 4004});
  const late = await open('a', 'guest', guest);
  await late.expect({closed: 4004});
});

test('deduplicate requests, replay until host receipt, recover guest state', {timeout: 15000}, async t => {
  const {open} = runtime(t);
  const host = await open('a', 'host', owner, true);
  await host.expect({type: 'ready'});
  const phone = await open('a', 'guest', guest);
  const actor = await phone.guestReady();
  for (const n of [1, 1, 2]) {
    phone.send(request(n));
    await phone.expect({type: 'stored', id: id(n)});
  }
  await host.expect({...request(1), actor});
  await host.expect({...request(2), actor});
  host.send({type: 'received', id: id(1)});
  await phone.expect({type: 'received', id: id(1)});
  const restored = await open('a', 'host', owner);
  await host.expect({closed: 4009});
  await restored.expect({type: 'ready'});
  await restored.expect({...request(2), actor});
  restored.send({type: 'received', id: id(2)});
  await phone.expect({type: 'received', id: id(2)});
  phone.send(request(1));
  await phone.expect({type: 'stored', id: id(1)});
  await phone.expect({type: 'received', id: id(1)});
  restored.send(state(2));
  await restored.expect({type: 'stored', id: id(2)});
  restored.send({...state(1), body: 's'.repeat(48)});
  await restored.expect({type: 'stored', id: id(1)});
  const rejoined = await open('a', 'guest', guest);
  assert.equal(await rejoined.guestReady(), actor);
  await rejoined.expect({type: 'state', body});
  await rejoined.expect({type: 'received', id: id(2)});
  await rejoined.expect({type: 'received', id: id(1)});
  const different = await open('a', 'guest', 'd'.repeat(32));
  assert.notEqual(await different.guestReady(), actor);
  await different.expect({type: 'state', body});
  different.send(request(1));
  await different.expect({closed: 1008});
});

test('limit guest bursts and reject oversized frames', {timeout: 15000}, async t => {
  const {open} = runtime(t);
  const host = await open('a', 'host', owner, true);
  await host.expect({type: 'ready'});
  const phone = await open('a', 'guest', guest);
  await phone.guestReady();
  for (let n = 1; n <= 25; n++) {
    phone.send(request(n));
    await phone.expect({type: n === 25 ? 'limit' : 'stored', id: id(n)});
  }
  phone.send({...request(26), body: 'a'.repeat(7100)});
  await phone.expect({closed: 1009});
});

test('allow large host snapshots but keep guest envelopes small', {timeout: 15000}, async t => {
  const {open} = runtime(t);
  const host = await open('a', 'host', owner, true);
  await host.expect({type: 'ready'});
  const phone = await open('a', 'guest', guest);
  const actor = await phone.guestReady();
  const snapshot = 's'.repeat(32768);
  host.send({...state(1), body: snapshot});
  await host.expect({type: 'stored', id: id(1)});
  await phone.expect({type: 'state', body: snapshot});
  const msg = {...request(2), body: 'a'.repeat(6000)};
  phone.send(msg);
  await host.expect({...msg, actor});
  await phone.expect({type: 'stored', id: id(2)});
  phone.send({...request(3), body: msg.body + 'a'});
  await phone.expect({closed: 1008});
  host.send({...state(2), body: snapshot + 's'});
  await host.expect({closed: 1008});
});

test('expiry alarm closes sockets and clears the room', {timeout: 15000}, async t => {
  const short = source.replace(/const ROOM_LIFETIME = [^;]+;/, 'const ROOM_LIFETIME = 1000;');
  assert.notEqual(short, source);
  const {open} = runtime(t, short);
  const host = await open('a', 'host', owner, true);
  await host.expect({type: 'ready'});
  const phone = await open('a', 'guest', guest);
  const actor = await phone.guestReady();
  phone.send(request(1));
  await host.expect({...request(1), actor});
  await host.expect({closed: 4004});
  await phone.expect({type: 'stored', id: id(1)});
  await phone.expect({closed: 4004});
  const returning = await open('a', 'host', owner);
  await returning.expect({closed: 4004});
  const fresh = await open('a', 'host', guest, true);
  await fresh.expect({type: 'ready'});
  fresh.send(state(1));
  await fresh.expect({type: 'stored', id: id(1)});
});
