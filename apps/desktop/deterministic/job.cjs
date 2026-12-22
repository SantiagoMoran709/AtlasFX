const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { Decoder, MAX_FRAME } = require('./decoder.cjs');
const { mixBlock, BLOCK, RATE, toSample } = require('./audio.cjs');

function processRun(exe, args, stdio, signal) {
  const child = spawn(
    exe,
    ['-hide_banner', '-loglevel', 'error', '-xerror', '-nostdin', ...args],
    { stdio, signal, windowsHide: true },
  );
  let error = '';
  child.stderr.on('data', (b) => {
    error = (error + b).slice(-2048);
  });
  for (const pipe of [child.stdin, child.stdio[3]]) pipe?.on('error', () => {});
  const done = new Promise((resolve, reject) => {
    child.on('error', (e) => {
      error = e.message;
    });
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(Error(error || 'FFmpeg interrumpido')),
    );
  });
  done.catch(() => {});
  return { child, done };
}
function send(stream, buf) {
  return new Promise((resolve, reject) =>
    stream.write(buf, (e) => (e ? reject(e) : resolve())),
  );
}
class ExportJob {
  constructor(exe, sources, project) {
    this.id = randomUUID();
    this.exe = exe;
    this.sources = sources;
    this.project = project;
    this.abort = new AbortController();
    this.readers = new Map();
    this.inputs = new Map();
    this.frames = 0;
    this.peakReaders = 0;
    this.peakFrameBytes = 0;
    this.pcmBytes = 0;
  }
  async prepare() {
    const p = this.project,
      { width, height, fps, audioMix } = p.settings;
    this.effects = require('./mix-effects.cjs').mixEffects(audioMix);
    if (
      ![width, height, fps].every(Number.isInteger) ||
      width < 2 ||
      height < 2 ||
      width > 1920 ||
      height > 1080 ||
      width % 2 ||
      height % 2 ||
      fps < 1 ||
      fps > 60
    )
      throw Error('Perfil experimental no compatible');
    this.duration = p.tracks.reduce(
      (end, t) =>
        t.clips.reduce((time, c) => Math.max(time, c.start + c.duration), end),
      0,
    );
    this.count = Math.ceil((this.duration * fps) / 1e6);
    if (!this.count || this.duration > 3600e6)
      throw Error('Duración no compatible');
    this.dir = await fs.mkdtemp(path.join(tmpdir(), 'atlasfx-det-'));
    const disk = await fs.statfs(this.dir);
    if (disk.bavail * disk.bsize < 3 * 1024 ** 3)
      throw Error('Se requieren 3 GiB libres para el prototipo');
    for (const [id, file] of this.sources) {
      if (!p.assets[id]?.metadata?.hasAudio) continue;
      const pcm = path.join(this.dir, randomUUID() + '.pcm');
      const cap = 512 * 1024 ** 2 - this.pcmBytes;
      if (cap < 8) throw Error('Caché PCM llena');
      const decode = processRun(
        this.exe,
        [
          '-protocol_whitelist',
          'file',
          '-format_whitelist',
          'mov,matroska,webm,wav,mp3,png_pipe,jpeg_pipe',
          '-i',
          file,
          '-map',
          '0:a:0',
          '-af',
          'aresample=48000:first_pts=0',
          '-ac',
          '2',
          '-f',
          'f32le',
          '-fs',
          String(cap),
          '-n',
          pcm,
        ],
        ['ignore', 'ignore', 'pipe'],
        this.abort.signal,
      );
      await decode.done;
      const size = (await fs.stat(pcm)).size;
      if (size >= cap || size % 8) throw Error('Caché PCM fuera del límite');
      this.pcmBytes += size;
      this.inputs.set(id, { handle: await fs.open(pcm), samples: size / 8 });
    }
    this.file = path.join(this.dir, 'revision.mp4');
    this.encoder = processRun(
      this.exe,
      [
        '-f',
        'image2pipe',
        '-framerate',
        String(fps),
        '-c:v',
        'png',
        '-i',
        'pipe:0',
        '-f',
        'f32le',
        '-ar',
        String(RATE),
        '-ac',
        '2',
        '-i',
        'pipe:3',
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '14',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-fs',
        String(2 * 1024 ** 3),
        '-n',
        this.file,
      ],
      ['pipe', 'ignore', 'pipe', 'pipe'],
      this.abort.signal,
    );
    this.audio = this.writeAudio();
    this.audio.catch((e) => {
      this.failure = e;
      this.abort.abort();
    });
  }
  async writeAudio() {
    const samples = toSample(this.duration);
    for (let start = 0; start < samples; start += BLOCK) {
      this.abort.signal.throwIfAborted();
      await send(
        this.encoder.child.stdio[3],
        await mixBlock(
          this.project,
          this.inputs,
          start,
          Math.min(BLOCK, samples - start),
          this.effects,
        ),
      );
    }
    this.encoder.child.stdio[3].end();
  }
  async select(requests) {
    this.abort.signal.throwIfAborted();
    if (!Array.isArray(requests) || requests.length > 4)
      throw Error('Máximo cuatro capas de medios simultáneas');
    const active = new Set(requests.map((r) => r.id));
    for (const [id, d] of this.readers)
      if (!active.has(id)) {
        await d.close();
        this.readers.delete(id);
      }
    const result = [];
    for (const { id, asset, at } of requests) {
      if (
        !this.sources.has(asset) ||
        !Number.isSafeInteger(at) ||
        at < 0 ||
        typeof id !== 'string'
      )
        throw Error('Solicitud de cuadro inválida');
      let d = this.readers.get(id);
      if (!d) {
        d = new Decoder(this.exe, this.sources.get(asset), this.abort.signal);
        this.readers.set(id, d);
      }
      result.push(await d.select(at));
    }
    this.peakReaders = Math.max(this.peakReaders, this.readers.size);
    return result;
  }
  async write(index, bytes) {
    this.abort.signal.throwIfAborted();
    if (
      index !== this.frames ||
      index >= this.count ||
      !(bytes instanceof ArrayBuffer) ||
      !bytes.byteLength ||
      bytes.byteLength > MAX_FRAME
    )
      throw Error('Cuadro de salida inválido');
    await send(this.encoder.child.stdin, Buffer.from(bytes));
    this.frames++;
    this.peakFrameBytes = Math.max(this.peakFrameBytes, bytes.byteLength);
  }
  async finish() {
    if (this.frames !== this.count) throw Error('Secuencia incompleta');
    this.encoder.child.stdin.end();
    await Promise.all([this.audio, this.encoder.done]);
    this.outputSize = (await fs.stat(this.file)).size;
    if (this.outputSize >= 2 * 1024 ** 3)
      throw Error('Resultado fuera del límite');
    this.ready = true;
    return this.file;
  }
  async readRange(start, end) {
    if (
      !this.ready ||
      ![start, end].every(Number.isSafeInteger) ||
      start < 0 ||
      end <= start ||
      end - start > 1024 * 1024
    )
      throw Error('Rango de revisión inválido');
    const handle = await fs.open(this.file, 'r');
    try {
      const bytes = Buffer.alloc(end - start);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
      return bytes.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
  async dispose() {
    this.ready = false;
    this.abort.abort();
    await Promise.allSettled([
      this.audio,
      this.encoder?.done,
      ...[...this.readers.values()].map((d) => d.close()),
    ]);
    await Promise.all([...this.inputs.values()].map((i) => i.handle.close()));
    if (this.dir)
      await fs.rm(this.dir, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 50,
      });
  }
}
module.exports = { ExportJob };
