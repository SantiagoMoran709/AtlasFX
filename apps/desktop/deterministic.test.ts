import { expect, it } from 'vitest';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  frameToTime,
  seconds,
  createProject,
  createClip,
  createTrack,
  type Asset,
} from '../../packages/core/src';

const require = createRequire(import.meta.url);
const { mixBlock, BLOCK } = require('./deterministic/audio.cjs');
const { mixEffects } = require('./deterministic/mix-effects.cjs');
const { ExportJob } = require('./deterministic/job.cjs');
it('calcula los tiempos desde el índice incluso al final de una hora', () => {
  for (const fps of [24, 25, 30, 60]) {
    expect(frameToTime(3600 * fps, fps)).toBe(seconds(3600));
    expect(frameToTime(3600 * fps - 1, fps)).toBe(
      Math.round((3600 - 1 / fps) * 1e6),
    );
  }
});
it('mezcla recorte, velocidad, ganancia, fundido y silencio por muestras', async () => {
  const p = createProject();
  const a: Asset = {
    id: crypto.randomUUID(),
    kind: 'audio',
    name: 'rampa',
    duration: seconds(1),
    mime: 'audio/wav',
  };
  const clip = {
    ...createClip(a),
    speed: 2,
    sourceIn: seconds(0.01),
    fadeIn: seconds(0.01),
    volume: 0.5,
  };
  const track = createTrack('audio', 'voz');
  track.volume = 0.5;
  track.clips.push(clip);
  p.tracks = [track];
  p.settings.masterVolume = 0.5;
  const data = new Float32Array(48000 * 2);
  for (let i = 0; i < 48000; i++) data[i * 2] = data[i * 2 + 1] = i / 48000;
  const dir = await mkdtemp(path.join(tmpdir(), 'atlas-pcm-test-'));
  const file = path.join(dir, 'rampa.pcm');
  try {
    await writeFile(file, Buffer.from(data.buffer));
    const handle = await open(file, 'r');
    try {
      const inputs = new Map([[a.id, { handle, samples: 48000 }]]);
      const b = await mixBlock(p, inputs, 0, 512);
      expect(b.readFloatLE(0)).toBe(0);
      expect(b.readFloatLE(240 * 8)).toBeCloseTo(0.02 * 0.5 * 0.125, 7);
      track.muted = true;
      expect(
        (await mixBlock(p, inputs, 0, 512)).every((n: number) => n === 0),
      ).toBe(true);
      track.muted = false;
      clip.audioDetached = true;
      expect(
        (await mixBlock(p, inputs, 0, 512)).every((n: number) => n === 0),
      ).toBe(true);
      await expect(mixBlock(p, inputs, 0, BLOCK + 1)).rejects.toThrow();
    } finally {
      await handle.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('conserva el estado de ducking al cruzar bloques y recupera la música', () => {
  const apply = mixEffects({
    ducking: true,
    voiceTrackId: 'v',
    musicTrackId: 'm',
  });
  let last = 0;
  for (let block = 0; block < 10; block++) {
    const out = new Float32Array(8192),
      voice = new Float32Array(8192).fill(block === 0 ? 0.25 : 0);
    apply(out, voice, new Float32Array(8192).fill(0.5), 1);
    last = out.at(-1)!;
    if (!block) expect(last - 0.25).toBeCloseTo(0.5 * 10 ** (-12 / 20), 5);
  }
  expect(last).toBeCloseTo(0.5, 5);
});
it('aplica la campana de 3,5 kHz al bus de voz', () => {
  const apply = mixEffects({ eqEnabled: true, body: 0, clarity: 4, deEss: 0 });
  const signal = new Float32Array(8192);
  for (let i = 0; i < 4096; i++)
    signal[2 * i] = Math.sin((2 * Math.PI * 3500 * i) / 48000);
  const out = new Float32Array(8192);
  apply(out, signal, new Float32Array(8192), 1);
  const peak = Math.max(...out.slice(4096));
  expect(20 * Math.log10(peak)).toBeCloseTo(4, 2);
});
it('rechaza cuadros y lecturas fuera del contrato y respeta cancelación', async () => {
  const job = new ExportJob('', new Map(), createProject());
  await expect(job.write(2, new ArrayBuffer(4))).rejects.toThrow();
  await expect(job.readRange(0, 1025 * 1024)).rejects.toThrow();
  await expect(job.select(Array(5).fill({}))).rejects.toThrow();
  await job.dispose();
  await expect(job.select([])).rejects.toThrow();
});
it('propaga un error de escritura sin contabilizar el cuadro', async () => {
  const job = new ExportJob('', new Map(), createProject());
  job.count = 1;
  job.encoder = {
    child: {
      stdin: {
        write: (_bytes: unknown, cb: (e: Error) => void) => cb(Error('ENOSPC')),
      },
    },
  };
  await expect(job.write(0, new ArrayBuffer(8))).rejects.toThrow('ENOSPC');
  expect(job.frames).toBe(0);
});

it.skipIf(!process.env.ATLASFX_QA_FFMPEG)(
  'selecciona el intervalo PTS correcto en video VFR real',
  async () => {
    const { Decoder } = require('./deterministic/decoder.cjs');
    const { execFileSync } = require('node:child_process');
    const ff = process.env.ATLASFX_QA_FFMPEG!;
    const dir = await mkdtemp(path.join(tmpdir(), 'atlas-vfr-test-'));
    const file = path.join(dir, 'vfr.mp4');
    try {
      execFileSync(
        ff,
        [
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=s=64x64:r=10:d=0.8',
          '-vf',
          "select='eq(n,0)+eq(n,3)+eq(n,7)'",
          '-fps_mode',
          'vfr',
          '-c:v',
          'libx264',
          file,
        ],
        { windowsHide: true },
      );
      const reader = new Decoder(ff, file, new AbortController().signal);
      try {
        expect(await reader.select(0)).toBeInstanceOf(Buffer);
        expect(await reader.select(299999)).toBeNull();
        expect(await reader.select(300000)).toBeInstanceOf(Buffer);
        expect(reader.current.pts).toBe(300000);
        expect(await reader.select(699999)).toBeNull();
        expect(await reader.select(700000)).toBeInstanceOf(Buffer);
        expect(reader.current.pts).toBe(700000);
      } finally {
        await reader.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
