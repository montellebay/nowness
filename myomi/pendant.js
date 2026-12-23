// Bluetooth side of MyOmi: connect, clock, recording state, storage. It never listens to live audio,
// because the pendant stores nothing while an app does (firmware 3.0.26 transport.c). No page elements here.
import {
  UUID, RING, storageProtocol, parseInfo, parseReadBegin, parseDone, encodeRead, encodeAdvanceId, RecordAssembler,
} from '../omi-lab/protocol.js';

const ACK_REASON = { 6: 'command not understood', 9: 'storage not ready', 10: 'position out of range', 11: 'storage was cleared or repaired meanwhile' };
const bytesOf = (dv) => new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));

export class Pendant {
  constructor({ onDisconnect, onBattery } = {}) {
    this.onDisconnect = onDisconnect; this.onBattery = onBattery;
    this.device = null; this.chars = {}; this.firmware = ''; this.battery = null;
    this.waiter = null;           // the one storage command in progress
    this.queue = Promise.resolve(); // Chrome allows one Bluetooth operation at a time
  }

  get connected() { return !!this.device?.gatt.connected; }

  async choose() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Omi' }, { services: [UUID.omiService] }],
      optionalServices: [UUID.omiService, UUID.storageService, UUID.settingsService, UUID.timeService, UUID.batteryService, UUID.infoService],
    });
    // Chrome can hand back the same device again; drop the earlier listeners so nothing is heard twice.
    this.listeners?.abort();
    this.listeners = new AbortController();
    this.device = device;
    device.addEventListener('gattserverdisconnected', () => {
      this.fail(new Error('the pendant disconnected'));
      this.onDisconnect?.();
    }, { signal: this.listeners.signal });
  }

  async connect() {
    // Listeners belong to one connection, so a reconnect never hears a notification twice.
    this.conn?.abort();
    this.conn = new AbortController();
    const server = await this.device.gatt.connect();
    const get = async (svc, ch) => (await server.getPrimaryService(svc)).getCharacteristic(ch);
    this.firmware = new TextDecoder().decode(await (await get(UUID.infoService, UUID.firmwareRevision)).readValue()).replace(/\0/g, '').trim();
    if (storageProtocol(this.firmware) !== 'ring') throw new Error(`firmware ${this.firmware || 'unknown'} is not supported (needs 3.0.20 or later)`);
    this.chars = {
      storage: await get(UUID.storageService, UUID.storageData),
      mute: await get(UUID.settingsService, UUID.settingsMute),
      timeWrite: await get(UUID.timeService, UUID.timeWrite),
      timeRead: await get(UUID.timeService, UUID.timeRead),
      battery: await get(UUID.batteryService, UUID.batteryLevel),
    };
    this.battery = (await this.chars.battery.readValue()).getUint8(0);
    this.chars.battery.addEventListener('characteristicvaluechanged', (e) => { this.battery = e.target.value.getUint8(0); this.onBattery?.(this.battery); }, { signal: this.conn.signal });
    await this.chars.battery.startNotifications();
    this.chars.storage.addEventListener('characteristicvaluechanged', (e) => this.onStorage(bytesOf(e.target.value)), { signal: this.conn.signal });
    await this.chars.storage.startNotifications();
  }

  disconnect() { if (this.connected) this.device.gatt.disconnect(); }

  op(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }

  // ---- clock and recording state ----
  async setClock() {
    const dv = new DataView(new ArrayBuffer(4));
    const now = Math.floor(Date.now() / 1000);
    dv.setUint32(0, now, true);
    await this.op(() => this.chars.timeWrite.writeValue(dv.buffer));
    const back = (await this.op(() => this.chars.timeRead.readValue())).getUint32(0, true);
    if (Math.abs(back - now) > 5) throw new Error('the pendant did not take the time');
  }
  async isRecording() { return (await this.op(() => this.chars.mute.readValue())).getUint8(0) === 0; }
  async setRecording(on) {
    await this.op(() => this.chars.mute.writeValue(new Uint8Array([on ? 0 : 1])));
    return this.isRecording();
  }

  // ---- storage commands, one at a time ----
  fail(err) { const w = this.waiter; if (w) { this.waiter = null; clearInterval(w.timer); w.reject(err); } }

  command(bytes, { quietMs, onNotify }) {
    return this.op(() => new Promise((resolve, reject) => {
      if (!this.connected) { reject(new Error('not connected')); return; }
      const w = { onNotify, reject, last: performance.now() };
      w.resolve = (v) => { if (this.waiter === w) { this.waiter = null; clearInterval(w.timer); resolve(v); } };
      w.timer = setInterval(() => {
        if (performance.now() - w.last > quietMs && this.waiter === w) this.fail(new Error(`no answer from the pendant for ${quietMs / 1000} s`));
      }, 500);
      this.waiter = w;
      this.chars.storage.writeValue(bytes).catch((e) => { if (this.waiter === w) this.fail(e); });
    }));
  }

  onStorage(v) {
    const w = this.waiter;
    if (!w || !v.length) return;
    w.last = performance.now();
    if (v[0] === RING.notifyAck && v[1] !== 0) { this.fail(new Error(`the pendant refused: ${ACK_REASON[v[1]] || `status ${v[1]}`}`)); return; }
    try { w.onNotify(v, w.resolve); } catch (e) { this.fail(e); }
  }

  async info() {
    const info = await this.command(new Uint8Array([RING.cmdInfo]), {
      quietMs: 10000,
      onNotify: (v, done) => { if (v[0] === RING.notifyInfo) done(parseInfo(v)); },
    });
    if (!info?.ringKey) throw new Error('this firmware does not name its storage, so audio cannot be tracked safely');
    if (info.packetSize !== RING.recordSize) throw new Error(`unexpected record size ${info.packetSize}`);
    return info;
  }

  // Reads exactly `count` records from startSeq, or throws. Nothing changes on the pendant.
  async read(startSeq, count, onProgress) {
    const asm = new RecordAssembler();
    const records = [];
    let begun = false;
    try {
      await this.command(encodeRead(startSeq, count), {
        quietMs: 15000,
        onNotify: (v, done) => {
          if (v[0] === RING.notifyReadBegin) {
            const b = parseReadBegin(v);
            if (b.startSeq !== startSeq || b.packetCount !== count) throw new Error('the pendant offered different audio than asked');
            begun = true;
          } else if (v[0] === RING.notifyData && begun) {
            records.push(...asm.append(v.subarray(1)));
            onProgress?.(records.length);
          } else if (v[0] === RING.notifyDone && begun) {
            const d = parseDone(v);
            if (d.status !== 0) throw new Error(`the pendant ended the read early (status ${d.status})`);
            if (records.length !== count || asm.pending || d.nextSeq !== startSeq + count) throw new Error(`incomplete read: ${records.length} of ${count} records`);
            done();
          }
        },
      });
    } catch (e) {
      // Tell the pendant to stop sending; late leftovers are ignored until the next read begins.
      if (this.connected) await this.op(() => this.chars.storage.writeValue(new Uint8Array([RING.cmdStop]))).catch(() => {});
      throw e;
    }
    const out = new Uint8Array(count * RING.recordSize);
    records.forEach((r, i) => out.set(r, i * RING.recordSize));
    return out;
  }

  // The answer is checked against the pendant's own storage info, not only its acknowledgement.
  async free(ringKey, upTo) {
    await this.command(encodeAdvanceId(ringKey, upTo), { quietMs: 20000, onNotify: (v, done) => { if (v[0] === RING.notifyAck) done(); } });
    const info = await this.info();
    if (info.ringKey !== ringKey || info.readSeq < upTo) throw new Error('the pendant still holds the audio');
    return info;
  }
  async clear(ringKey) {
    await this.command(new Uint8Array([RING.cmdClear]), { quietMs: 20000, onNotify: (v, done) => { if (v[0] === RING.notifyAck) done(); } });
    const info = await this.info();
    if (info.ringKey === ringKey) throw new Error('the pendant still holds the audio');
    return info;
  }
}
