const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const MAX_FRAME = 10 * 1024 * 1024;
async function* pngFrames(stream) {
  let data = Buffer.alloc(0),
    offset = 8;
  for await (const chunk of stream) {
    data = Buffer.concat([data, chunk]);
    while (offset + 12 <= data.length) {
      if (!data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
        throw Error('Firma PNG inválida');
      const next = offset + 12 + data.readUInt32BE(offset);
      if (next > MAX_FRAME) throw Error('Cuadro demasiado grande');
      if (next > data.length) break;
      const end = data.toString('ascii', offset + 4, offset + 8) === 'IEND';
      offset = next;
      if (end) {
        const frame = Buffer.from(data.subarray(0, offset));
        if (frame.readUInt32BE(16) > 1920 || frame.readUInt32BE(20) > 1080)
          throw Error('Resolución de origen fuera del prototipo');
        data = data.subarray(offset);
        offset = 8;
        yield frame;
      }
    }
  }
  if (data.length) throw Error('Cuadro PNG truncado');
}

class Decoder {
  constructor(executable, file, signal) {
    this.child = spawn(
      executable,
      [
        '-hide_banner',
        '-nostdin',
        '-nostats',
        '-loglevel',
        'info',
        '-xerror',
        '-max_pixels',
        '2073600',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        'mov,matroska,webm,wav,mp3,png_pipe,jpeg_pipe',
        '-i',
        file,
        '-map',
        '0:v:0',
        '-vf',
        'settb=1/1000000,showinfo=checksum=0',
        '-fps_mode',
        'passthrough',
        '-threads',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, signal },
    );
    this.done = new Promise((resolve) => {
      this.child.on('error', (e) => {
        this.error = e.message;
      });
      this.child.once('close', (code) => resolve(code));
    });
    this.times = [];
    this.closed = false;
    const lines = createInterface({ input: this.child.stderr });
    lines.on('line', (line) => {
      const m = /Parsed_showinfo.*?\bn:\s*\d+\s+pts:\s*(-?\d+)/.exec(line);
      if (m) {
        if (this.times.length >= 512) {
          this.error = 'Cola de PTS llena';
          this.child.kill();
        } else this.times.push(Number(m[1]));
        this.wake?.();
      } else this.last = line;
    });
    lines.on('close', () => {
      this.closed = true;
      this.wake?.();
    });
    this.stream = pngFrames(this.child.stdout);
  }
  async read() {
    const { value, done } = await this.stream.next();
    if (done) {
      if ((await this.done) !== 0)
        throw Error(this.error || this.last || 'Decodificación interrumpida');
      return null;
    }
    while (!this.times.length && !this.closed)
      await new Promise((resolve) => {
        this.wake = resolve;
      });
    if (!this.times.length || this.error)
      throw Error(this.error || 'Falta el PTS del cuadro');
    return { pts: this.times.shift(), bytes: value };
  }
  async select(at) {
    if (this.current && at < this.current.pts && this.started)
      throw Error('Búsqueda inversa fuera del prototipo');
    if (!this.current) {
      this.current = await this.read();
      if (!this.current) throw Error('Medio sin video');
      this.next = await this.read();
    }
    while (this.next && this.next.pts <= at) {
      this.current = this.next;
      this.next = await this.read();
    }
    if (at < this.current.pts) return null;
    this.started = true;
    if (this.delivered === this.current) return null;
    this.delivered = this.current;
    return this.current.bytes;
  }
  async close() {
    this.child.kill();
    this.child.stdout.destroy();
    await this.done;
  }
}
module.exports = { Decoder, MAX_FRAME };
