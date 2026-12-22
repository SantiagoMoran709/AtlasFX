// PCM stereo float32 at 48 kHz. Each window is addressed from the project origin.
const RATE = 48000,
  BLOCK = 4096;
const toSample = (us) => Math.round((us * RATE) / 1000000);
const { mixEffects } = require('./mix-effects.cjs');
async function mixBlock(
  project,
  inputs,
  start,
  count,
  effects = mixEffects(project.settings.audioMix),
) {
  if (count > BLOCK) throw Error('Bloque PCM demasiado grande');
  const out = new Float32Array(count * 2);
  const voice = new Float32Array(out.length),
    music = new Float32Array(out.length);
  const mix = project.settings.audioMix;
  for (const track of project.tracks) {
    const bus =
      track.id === mix?.voiceTrackId
        ? voice
        : track.id === mix?.musicTrackId
          ? music
          : out;
    if (track.muted || !track.visible) continue;
    for (const clip of track.clips) {
      const input = inputs.get(clip.assetId);
      if (!input || clip.audioDetached) continue;
      const begin = toSample(clip.start),
        end = toSample(clip.start + clip.duration);
      const first = Math.max(begin, start),
        last = Math.min(end, start + count);
      if (first >= last) continue;
      const speed = clip.speed ?? 1;
      if (!(speed > 0 && speed <= 16)) throw Error('Velocidad no compatible');
      const position = (i) => toSample(clip.sourceIn) + (i - begin) * speed;
      const base = Math.floor(position(first)),
        max = Math.min(input.samples, Math.floor(position(last - 1)) + 2);
      if (base >= max) continue;
      const raw = Buffer.alloc((max - base) * 8);
      const { bytesRead } = await input.handle.read(
        raw,
        0,
        raw.length,
        base * 8,
      );
      if (bytesRead !== raw.length) throw Error('PCM incompleto');
      const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
      const gain = clip.volume * (track.volume ?? 1);
      const fadeIn = toSample(clip.fadeIn ?? 0),
        fadeOut = toSample(clip.fadeOut ?? 0);
      for (let i = first; i < last; i++) {
        const x = position(i) - base,
          j = Math.floor(x);
        if (j >= pcm.length / 2) break;
        const f = x - j,
          k = Math.min(j + 1, pcm.length / 2 - 1);
        const envelope = Math.min(
          1,
          fadeIn ? (i - begin) / fadeIn : 1,
          fadeOut ? (end - i) / fadeOut : 1,
        );
        for (let c = 0; c < 2; c++)
          bus[(i - start) * 2 + c] +=
            gain * envelope * (pcm[j * 2 + c] * (1 - f) + pcm[k * 2 + c] * f);
      }
    }
  }
  effects(out, voice, music, project.settings.masterVolume ?? 1);
  return Buffer.from(out.buffer);
}
module.exports = { mixBlock, toSample, RATE, BLOCK };
