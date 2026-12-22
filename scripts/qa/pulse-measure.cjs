const { spawnSync } = require('node:child_process');
function measure(decoder, file, duration) {
  const data = {
    packetTiming: require('./export-timing.cjs').packetTiming(decoder, file),
  };
  const metrics = spawnSync(
    decoder,
    [
      '-hide_banner',
      '-nostats',
      '-xerror',
      '-i',
      file,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-vf',
      'blackdetect=d=0.04:pix_th=0.2',
      '-af',
      'silencedetect=n=-35dB:d=0.08',
      '-fps_mode',
      'passthrough',
      '-f',
      'null',
      '-',
    ],
    { windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  if (metrics.status !== 0)
    throw Error('No se decodificó la secuencia completa');
  const starts = (pattern) =>
    [...metrics.stderr.matchAll(pattern)]
      .map((m) => Number(m[1]))
      .filter((t) => t < duration - 0.25);
  const flashes = starts(/black_end:([\d.]+)/g);
  const sounds = starts(/silence_end: ([\d.]+)/g);
  data.firstVideo = flashes.slice(0, 6);
  data.firstAudio = sounds.slice(0, 6);
  data.flashes = flashes.length;
  data.sounds = sounds.length;
  data.maxOffsetMs =
    flashes.length === sounds.length && sounds.length
      ? 1000 * Math.max(...flashes.map((t, i) => Math.abs(t - sounds[i])))
      : null;
  const offsets = flashes.map((t, i) => 1000 * (t - sounds[i]));
  data.offsetMs = [
    offsets[0],
    offsets[Math.floor(offsets.length / 2)],
    offsets.at(-1),
  ];
  data.decodedFrames = Number(
    [...metrics.stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1],
  );
  data.decodedTime = [...metrics.stderr.matchAll(/time=([\d:.]+)/g)].at(
    -1,
  )?.[1];
  return data;
}
module.exports = { measure };
