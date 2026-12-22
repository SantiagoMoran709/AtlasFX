import { AudioGraph } from '../../apps/web/src/audioGraph';
import { Compositor } from '../../apps/web/src/engine';
import {
  createProject,
  createClip,
  createTrack,
  seconds,
} from '../../packages/core/src/index';
import { exportVideo, formats } from '../../apps/web/src/exporter';
import { importMedia } from '../../apps/web/src/media';

export async function run(
  encoded: string,
  duration: number,
  fps: number,
  width: number,
  height: number,
  abortMs: number,
  native = false,
  samplePixels = true,
  clockPattern = false,
  layers = false,
  trace = false,
) {
  const mp4 = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const { asset, resource } = await importMedia(
    new File([mp4], 'pulsos.mp4', { type: 'video/mp4' }),
  );
  const p = createProject('Control de sincronía');
  p.settings = { ...p.settings, width, height, fps };
  p.assets[asset.id] = asset;
  const detached = createTrack('audio', 'Voz');
  for (let start = 0; start < duration; start += 5) {
    const clip = createClip(asset, seconds(start));
    clip.duration = seconds(Math.min(5, duration - start));
    detached.clips.push({ ...clip, id: crypto.randomUUID() });
    p.tracks[0].clips.push({ ...clip, audioDetached: true });
  }
  p.tracks.push(detached);
  const resources = { [asset.id]: resource };
  if (layers) {
    const { asset: other, resource: copy } = await importMedia(
      new File([mp4], 'segundo-medio.mp4', { type: 'video/mp4' }),
    );
    p.assets[other.id] = other;
    resources[other.id] = copy;
    const track = p.tracks[0];
    const first = track.clips[0];
    first.duration = seconds(2);
    const second = {
      ...first,
      id: crypto.randomUUID(),
      assetId: other.id,
      start: seconds(2),
      sourceIn: seconds(2),
      duration: seconds(3),
    };
    track.clips.push(second);
    track.transitions = [
      {
        from: first.id,
        to: second.id,
        kind: 'dissolve',
        duration: seconds(0.2),
      },
    ];
    const overlay = createTrack('video', 'Superposicion');
    overlay.clips.push({
      ...second,
      id: crypto.randomUUID(),
      scale: 0.2,
      x: 82,
      y: 78,
    });
    p.tracks.unshift(overlay);
  }
  const events: Record<string, unknown>[] = [];
  const origin = performance.now();
  const event = (name: string, fields: Record<string, unknown> = {}) =>
    events.push({ name, ms: performance.now() - origin, ...fields });
  const schedule = AudioGraph.prototype.schedule;
  const start = MediaRecorder.prototype.start;
  if (trace) {
    MediaRecorder.prototype.start = function (timeslice) {
      start.call(this, timeslice);
      event('recorder-start');
    };
    AudioGraph.prototype.schedule = function (...args) {
      const epoch = schedule.apply(this, args);
      event('audio-scheduled', {
        epoch,
        sampleRate: this.context.sampleRate,
        baseLatency: this.context.baseLatency,
      });
      return epoch;
    };
  }
  const traced = new Set<string>();
  const frames: number[] = [];
  let white = false;
  const original = Compositor.prototype.render;
  if (samplePixels || clockPattern || trace)
    Compositor.prototype.render = function (...args) {
      const value = original.apply(this, args);
      if (trace) {
        const at = args[2] / 1e6;
        const key = args[3] ? String(Math.floor(at * 10)) : 'ready';
        if (
          !traced.has(key) &&
          (!args[3] ||
            Math.floor(at * 10) % 10 === 4 ||
            at < 0.1 ||
            Math.abs(at - 2) < 0.1)
        ) {
          traced.add(key);
          const state = this as unknown as {
            elements: Map<string, HTMLVideoElement>;
            presentedVideo: WeakMap<HTMLVideoElement, number>;
          };
          event('render', {
            at,
            playing: args[3],
            audio: this.audioClock(),
            media: [...state.elements.values()]
              .filter((v) => v instanceof HTMLVideoElement)
              .map((v) => ({
                playhead: v.currentTime,
                pts: state.presentedVideo.get(v),
                ready: v.readyState,
                seeking: v.seeking,
              })),
          });
        }
      }
      if (args[3]) {
        const canvas = (this as unknown as { canvas: HTMLCanvasElement })
          .canvas;
        if (clockPattern) {
          const phase = (args[2] / 1e6) % 1;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = phase >= 0.4 && phase < 16 / 30 ? 'white' : 'black';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        if (!samplePixels) return value;
        const bright =
          canvas.getContext('2d')!.getImageData(128, 64, 1, 1).data[0] > 200;
        if (bright && !white) frames.push(args[2] / 1e6);
        white = bright;
      }
      return value;
    };
  const control = new AbortController();
  const timer = abortMs
    ? setTimeout(() => control.abort(), abortMs)
    : undefined;
  const mime = formats(native).find((format) =>
    native ? format.native : format.extension === 'mp4',
  )?.mime;
  if (!mime) throw Error('Falta codificador MP4');
  try {
    const result = await exportVideo(
      p,
      resources,
      { mime, width, height, fps, native, bitrate: 1000000 },
      control.signal,
      () => {},
    );
    return { ...result, frames, events };
  } finally {
    AudioGraph.prototype.schedule = schedule;
    MediaRecorder.prototype.start = start;
    Compositor.prototype.render = original;
    clearTimeout(timer);
    Object.values(resources).forEach((input) => URL.revokeObjectURL(input.url));
  }
}
