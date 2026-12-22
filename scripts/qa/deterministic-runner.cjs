const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { ExportJob } = require('../../apps/desktop/deterministic/job.cjs');
const { measure } = require('./pulse-measure.cjs');
const { readMarks } = require('./frame-pattern.cjs');
const [exeArg, sourceArg, ...cases] = process.argv.slice(2);
const exe = path.resolve(exeArg),
  source = path.resolve(sourceArg);
const work = require('node:fs').mkdtempSync(
  path.join(os.tmpdir(), 'atlas-det-qa-'),
);
app.setPath('userData', work);
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'atlasreview',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);
let job,
  win,
  busy = false,
  reference,
  cancelTest = false;
async function main() {
  protocol.handle('atlasreview', (request) =>
    require('../../apps/desktop/deterministic/review.cjs').reviewResponse(
      job,
      request,
    ),
  );
  const html = path.join(work, 'review.html');
  await fs.writeFile(
    html,
    '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src ' +
      "'none'" +
      '"><title>AtlasFX QA</title>',
  );
  win = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: path.resolve(__dirname, 'deterministic-preload.cjs'),
    },
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') console.error(e.message);
  });
  await win.loadFile(html);
  for (const op of ['select', 'write']) {
    ipcMain.handle('private-render:' + op, async (e, id, ...args) => {
      if (
        e.sender !== win.webContents ||
        e.senderFrame !== win.webContents.mainFrame ||
        !job ||
        job.id !== id ||
        busy
      )
        throw Error('Trabajo de exportación privado inválido');
      busy = true;
      try {
        if (op === 'write' && cancelTest && args[0] === 12) job.abort.abort();
        if (op === 'write' && reference && [15, 65, 91].includes(args[0]))
          await fs.writeFile(
            path.join(reference, args[0] + '.png'),
            Buffer.from(args[1]),
          );
        return await job[op](...args);
      } finally {
        busy = false;
      }
    });
  }
  const req = createRequire(path.resolve('apps/web/package.json'));
  const esbuild = createRequire(req.resolve('vite/package.json'))('esbuild');
  const build = await esbuild.build({
    entryPoints: [path.join(__dirname, 'deterministic-scenario.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'det',
    loader: { '.js': 'js' },
    plugins: [
      {
        name: 'worklet',
        setup(build) {
          build.onResolve({ filter: /duckingProcessor.*url/ }, () => ({
            path: 'worklet',
            namespace: 'offline',
          }));
          build.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
            contents: "export default ''",
          }));
        },
      },
    ],
  });
  await win.webContents.executeJavaScript(build.outputFiles[0].text + ';true');
  const alternate = path.join(work, 'segundo.mp4');
  const { spawnSync } = require('node:child_process');
  const variant = spawnSync(
    exe,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      source,
      '-vf',
      'eq=contrast=0.95',
      '-c:v',
      'libx264',
      '-c:a',
      'copy',
      '-n',
      alternate,
    ],
    { windowsHide: true },
  );
  if (variant.status !== 0) throw Error('No se pudo crear el segundo medio');
  const chromaFile = path.join(work, 'recorte.mp4');
  if (cases.some((text) => text.endsWith('@4'))) {
    const generate = spawnSync(
      exe,
      [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x00ff00:s=320x180:r=30:d=5,drawbox=x=0:y=0:w=iw:h=ih/2:c=red:t=fill',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-t',
        '5',
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        chromaFile,
      ],
      { windowsHide: true },
    );
    if (generate.status !== 0) throw Error('Error al crear muestra de chroma');
  }
  const tone = path.join(work, 'pista-tono.mp4');
  if (cases.some((text) => /@[56]$/.test(text))) {
    const generate = spawnSync(
      exe,
      [
        '-loglevel',
        'error',
        '-i',
        source,
        '-f',
        'lavfi',
        '-i',
        'sine=f=200:r=48000:d=5',
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-n',
        tone,
      ],
      { windowsHide: true },
    );
    if (generate.status !== 0) throw Error('Falló la generación del tono');
  }
  const baseline = measure(exe, source, 5);
  if (
    baseline.maxOffsetMs === null ||
    baseline.maxOffsetMs > 1 ||
    baseline.flashes !== 5 ||
    readMarks(exe, source, 5).sourceFramesSeen !== 150
  )
    throw Error('Patrón incorrecto');
  for (const [ordinal, item] of cases.entries()) {
    const [duration, fps, width, height, layer] = item.split('@').map(Number);
    const project = await win.webContents.executeJavaScript(
      '(()=>{try{return det.scenario(' +
        [duration, fps, width, height, !!layer, layer === 2].join(',') +
        ')}catch(e){console.error(e.stack);throw e}})()',
    );
    const sources = new Map([[Object.keys(project.assets)[0], source]]);
    if (layer) sources.set(Object.keys(project.assets)[1], alternate);
    if (layer === 4) {
      sources.set(Object.keys(project.assets)[1], chromaFile);
      const overlay = project.tracks[0].clips[0],
        base = project.tracks[1].clips[0];
      project.tracks[1].clips = [{ ...base, duration: 5e6 }];
      project.tracks[1].transitions = [];
      Object.assign(overlay, {
        sourceIn: 0,
        start: 0,
        duration: 5e6,
        x: 50,
        y: 50,
        scale: 0.5,
        chromaKey: {
          enabled: true,
          color: '#00ff00',
          tolerance: 0.2,
          softness: 0.1,
          spill: 0.5,
        },
      });
    }
    if (layer === 5 || layer === 6) {
      const second = Object.keys(project.assets)[1];
      sources.set(second, tone);
      const voice = project.tracks.at(-1);
      const music = {
        ...voice,
        id: require('node:crypto').randomUUID(),
        clips: voice.clips.map((c) => ({
          ...c,
          assetId: second,
          id: require('node:crypto').randomUUID(),
        })),
      };
      project.tracks.push(music);
      project.settings.audioMix = {
        voiceTrackId: layer === 5 ? voice.id : music.id,
        musicTrackId: layer === 5 ? music.id : voice.id,
        ducking: layer === 5,
        eqEnabled: layer === 6,
        body: 6,
        clarity: 0,
        deEss: 0,
      };
    }
    job = new ExportJob(exe, sources, project);
    const start = performance.now(),
      stop = path.join(work, ordinal + '.stop');
    const monitor = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-File',
        path.resolve(__dirname, 'export-memory.ps1'),
        process.pid,
        stop,
      ],
      { windowsHide: true },
    );
    let sampled = '';
    monitor.stdout.on('data', (b) => (sampled += b));
    const monitored = new Promise((resolve) => monitor.once('close', resolve));
    const output = path.join(work, ordinal + '.mp4');
    let stats;
    reference = layer === 2 ? work : null;
    cancelTest = layer === 3;
    try {
      await job.prepare();
      const count = await win.webContents.executeJavaScript(
        'det.render(' +
          JSON.stringify(project) +
          ',' +
          JSON.stringify(job.id) +
          ')',
      );
      await fs.copyFile(
        await job.finish(),
        output,
        require('node:fs').constants.COPYFILE_EXCL,
      );
      const review = await net.fetch('atlasreview://render/' + job.id, {
        headers: { Range: 'bytes=0-11' },
      });
      const header = Buffer.from(await review.arrayBuffer());
      if (review.status !== 206 || header.length !== 12)
        throw Error('Respuesta de rango incorrecta');
      if (header.toString('ascii', 4, 8) !== 'ftyp')
        throw Error('Revisión MP4 inválida');
      stats = {
        duration,
        fps,
        width,
        height,
        layers: !!layer,
        count,
        elapsedSeconds: (performance.now() - start) / 1000,
        peakReaders: job.peakReaders,
        peakFrameBytes: job.peakFrameBytes,
        pcmBytes: job.pcmBytes,
        outputBytes: (await fs.stat(output)).size,
      };
    } catch (error) {
      if (!cancelTest || job.frames !== 12 || !job.abort.signal.aborted)
        throw error;
      stats = {
        duration,
        fps,
        width,
        height,
        cancelled: true,
        processed: job.frames,
      };
    } finally {
      const dir = job.dir;
      await job.dispose();
      job = null;
      if (dir && (await fs.stat(dir).catch(() => null)))
        throw Error('Temporal pendiente');
      await fs.writeFile(stop, '');
      await monitored;
    }
    if (cancelTest) {
      console.log(JSON.stringify({ ...stats, clean: true, work }));
      continue;
    }
    const m = measure(exe, output, duration),
      marks = readMarks(exe, output, duration, fps);
    if (reference) {
      stats.visualPSNR = [];
      for (const index of [15, 65, 91]) {
        const compare = spawnSync(
          exe,
          [
            '-hide_banner',
            '-nostats',
            '-i',
            output,
            '-i',
            path.join(work, index + '.png'),
            '-filter_complex',
            '[0:v]select=eq(n\\,' +
              index +
              '),setpts=PTS-STARTPTS,format=gbrp[decoded];[1:v]format=gbrp[ref];[decoded][ref]psnr',
            '-an',
            '-frames:v',
            '1',
            '-f',
            'null',
            '-',
          ],
          { encoding: 'utf8', windowsHide: true },
        );
        const score = /average:([0-9.]+|inf)/.exec(compare.stderr)?.[1];
        if (compare.status !== 0 || !score) throw Error(compare.stderr);
        stats.visualPSNR.push({
          index,
          dB: score === 'inf' ? 100 : Number(score),
        });
      }
    }
    if (layer === 4) {
      const pixel = (y) => [
        ...spawnSync(
          exe,
          [
            '-loglevel',
            'error',
            '-ss',
            '.1'.padStart(3, '0'),
            '-i',
            output,
            '-vf',
            'format=rgb24,crop=1:1:' +
              Math.floor(width * 0.5) +
              ':' +
              Math.floor(height * y),
            '-frames:v',
            '1',
            '-f',
            'rawvideo',
            '-',
          ],
          { windowsHide: true },
        ).stdout,
      ];
      stats.topRGB = pixel(0.32);
      stats.bottomRGB = pixel(0.67);
    }
    if (layer === 5 || layer === 6) {
      function magnitude(file, start) {
        const pcm = spawnSync(
          exe,
          [
            '-loglevel',
            'error',
            '-i',
            file,
            '-ss',
            String(start),
            '-t',
            '0.05',
            '-vn',
            '-ac',
            '1',
            '-ar',
            '48000',
            '-f',
            'f32le',
            '-',
          ],
          { windowsHide: true },
        ).stdout;
        let x = 0,
          y = 0;
        for (let i = 0; i < pcm.length / 4; i++) {
          const angle = (2 * Math.PI * 200 * i) / 48000;
          x += pcm.readFloatLE(i * 4) * Math.cos(angle);
          y += pcm.readFloatLE(i * 4) * Math.sin(angle);
        }
        return Math.hypot(x, y) / (pcm.length / 4);
      }
      stats.duckDb =
        20 * Math.log10(magnitude(output, 0.48) / magnitude(output, 0.25));
      stats.recoveredDb =
        20 * Math.log10(magnitude(output, 0.98) / magnitude(output, 0.25));
      stats.eqDb =
        20 * Math.log10(magnitude(output, 0.25) / magnitude(tone, 0.25));
    }
    const ok =
      layer === 5
        ? Math.abs(stats.duckDb + 12) < 1 && Math.abs(stats.recoveredDb) < 1
        : layer === 6
          ? Math.abs(stats.eqDb - 3) < 1
          : layer === 4
            ? stats.topRGB[0] > 200 && Math.max(...stats.bottomRGB) < 20
            : reference
              ? stats.visualPSNR.every((v) => v.dB >= 35) &&
                m.decodedFrames === duration * fps
              : m.maxOffsetMs !== null &&
                m.maxOffsetMs <= 1000 / fps &&
                m.sounds === duration &&
                m.flashes === duration &&
                m.decodedFrames === duration * fps &&
                marks.wrongId === 0 &&
                marks.backwards === 0 &&
                marks.sourceFramesSeen === duration * Math.min(30, fps);
    const result = {
      ...stats,
      ...JSON.parse(sampled),
      ...m,
      ...marks,
      clean: true,
      ok,
      work,
    };
    await fs.writeFile(
      path.join(work, ordinal + '.json'),
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result));
    if (!ok)
      throw Error('El archivo final incumple la aceptación del escenario');
  }
}
app
  .whenReady()
  .then(main)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
