const { spawnSync } = require('node:child_process');

function createPattern(ffmpeg, output) {
  // One eight-bit frame number occupies less than 1% of the image.
  const boxes = [
    'color=c=black:s=320x180:r=30:d=5',
    "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(mod(n,30),12,15)'",
    'drawbox=x=32:y=16:w=64:h=8:color=black:t=fill',
  ];
  for (let bit = 0; bit < 8; bit++) {
    boxes.push(
      'drawbox=x=' +
        (32 + 8 * bit) +
        ":y=16:w=8:h=8:color=white:t=fill:enable='mod(floor(n/" +
        2 ** bit +
        "),2)'",
    );
  }
  const audio =
    'aevalsrc=if(between(mod(t\\,1)\\,0.4\\,0.55)\\,sin(2*PI*1000*t)*0.4\\,0):s=48000:d=5';
  const run = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-n',
      '-f',
      'lavfi',
      '-i',
      boxes.join(','),
      '-f',
      'lavfi',
      '-i',
      audio,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      output,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
  if (run.status !== 0) throw Error('Falló la creación del patrón.');
}

function readMarks(ffmpeg, file, duration, outputFps) {
  const bytesPerFrame = 64 * 8;
  const run = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-xerror',
      '-i',
      file,
      '-an',
      '-vf',
      'scale=320:180,crop=64:8:32:16,format=gray',
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-',
    ],
    { windowsHide: true, maxBuffer: bytesPerFrame * (duration * 65 + 100) },
  );
  if (run.status !== 0 || run.stdout.length % bytesPerFrame)
    throw Error('No se pudieron leer los números de cuadro.');
  let last = -1,
    cycle = 0,
    repeats = 0,
    backwards = 0;
  const unique = new Set();
  const digest=require('node:crypto').createHash('sha256');
  let wrongId=0;
  for (let at = 0; at < run.stdout.length; at += bytesPerFrame) {
    let id = 0;
    for (let bit = 0; bit < 8; bit++) {
      if (run.stdout[at + 64 * 4 + bit * 8 + 4] > 128) id += 2 ** bit;
    }
    digest.update(Buffer.from([id]));
    if(outputFps && id!==Math.floor(at/bytesPerFrame*30/outputFps)%150)wrongId++;
    if (id >= 150) throw Error('Marca de cuadro inválida.');
    if (last >= 0 && last - id > 75) cycle++;
    else if (id === last) repeats++;
    else if (id < last) backwards++;
    unique.add(cycle * 150 + id);
    last = id;
  }
  return {
    idSHA256:digest.digest('hex'),wrongId,
    sourceFramesSeen: unique.size,
    adjacentRepeats: repeats,
    backwards,
    sourceFramesAbsent: duration * 30 - unique.size,
  };
}

if (require.main === module) createPattern(process.argv[2], process.argv[3]);
module.exports = { readMarks };
