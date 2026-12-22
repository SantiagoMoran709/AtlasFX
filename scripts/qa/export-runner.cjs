const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn, spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const work = fs.mkdtempSync(path.join(tmpdir(), 'atlas-export-qa-'));
app.setPath('userData', work);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const req = createRequire(path.resolve('apps/web/package.json'));
const bundle = createRequire(req.resolve('vite/package.json'))('esbuild');
const [source, decoder, ...args] = process.argv.slice(2);
const native = args.includes('--native');
const samplePixels = !args.includes('--no-pixels');
const clockPattern = args.includes('--clock-pattern');
const markers = args.includes('--markers');
const { readMarks } = require('./frame-pattern.cjs');
const layers = args.includes('--layers');
const trace = args.includes('--trace');
const cases = args.filter((arg) => !arg.startsWith('--'));
if (!source || !decoder || !cases.length)
  throw Error('Uso: runner archivo-pulsos.mp4 ffmpeg duración...');
const measure=(file,duration)=>require('./pulse-measure.cjs').measure(decoder,file,duration);
app.whenReady().then(async () => {
  try {
    fs.copyFileSync(
      'apps/web/src/duckingProcessor.js',
      path.join(work, 'ducking.js'),
    );
    const built = await bundle.build({
      entryPoints: ['scripts/qa/export-scenario.ts'],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'bench',
      loader: { '.js': 'js' },
      logLevel: 'silent',
      plugins: [
        {
          name: 'worklet',
          setup(build) {
            build.onResolve({ filter: /duckingProcessor.*url/ }, () => ({
              path: 'ducking',
              namespace: 'worklet',
            }));
            build.onLoad({ filter: /.*/, namespace: 'worklet' }, () => ({
              contents: 'export default ' + JSON.stringify('./ducking.js'),
            }));
          },
        },
      ],
    });
    const code = built.outputFiles[0].text;
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        backgroundThrottling: false,
        preload: path.resolve('apps/desktop/preload.cjs'),
      },
    });
    let simulateDiskFull = false;
    if (native) {
      const scratch = path.join(work, 'native-temp');
      fs.mkdirSync(scratch);
      process.env.TMP = scratch;
      process.env.TEMP = scratch;
      process.env.ATLASFX_FFMPEG = path.resolve(decoder);
      const { ipcMain } = require('electron');
      const ipc = {
        handle(channel, handler) {
          ipcMain.handle(channel, (event, ...params) => {
            if (channel === 'atlasfx:ffmpeg-write' && simulateDiskFull) {
              simulateDiskFull = false;
              throw Error('ENOSPC (QA)');
            }
            return handler(event, ...params);
          });
        },
      };
      require('../../apps/desktop/ffmpeg.cjs').installFFmpeg(
        ipc,
        (event) => event.sender === win.webContents,
        app,
      );
    }
    fs.writeFileSync(
      path.join(work, 'test.html'),
      '<!doctype html><title>AtlasFX QA</title>',
    );
    await win.loadFile(path.join(work, 'test.html'));
    await win.webContents.executeJavaScript(code + ';true');
    const media = fs.readFileSync(source).toString('base64');
    const calibration = measure(source, 5);
    if (markers) {
      Object.assign(calibration, readMarks(decoder, source, 5));
      if (
        calibration.sourceFramesSeen !== 150 ||
        calibration.adjacentRepeats ||
        calibration.backwards
      )
        throw Error('Invalid frame pattern');
    }
    console.log(JSON.stringify({ source: calibration }));
    if (
      calibration.flashes !== 5 ||
      calibration.sounds !== 5 ||
      calibration.maxOffsetMs === null ||
      calibration.maxOffsetMs > 1
    )
      throw Error('Patrón inválido');
    let syncFailed = false;
    for (const item of cases) {
      const fault = item === 'enospc';
      simulateDiskFull = fault;
      const [duration, rate] = (fault ? '5' : item).split('@').map(Number);
      const abort = duration === 0;
      if (layers && duration !== 5)
        throw Error('El caso de capas requiere 5 s');
      const started = Date.now();
      const opts = duration === 60 ? [rate || 25, 1280, 720] : [30, 854, 480];
      const params = JSON.stringify([
        media,
        abort ? 5 : duration,
        ...opts,
        abort ? 1400 : 0,
        native,
        samplePixels,
        clockPattern,
        layers,
        trace,
      ]);
      const stop = path.join(work, item + '.done');
      const monitor = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-File',
          path.resolve('scripts/qa/export-memory.ps1'),
          process.pid,
          stop,
        ],
        { windowsHide: true },
      );
      let memory = '';
      monitor.stdout.on('data', (chunk) => (memory += chunk));
      const monitored = new Promise((resolve) =>
        monitor.once('close', resolve),
      );
      let peakTempBytes = 0;
      const sampleTemp = () => {
        if (!native) return;
        for (const job of fs
          .readdirSync(process.env.TMP)
          .filter((x) => x.startsWith('atlasfx-export-'))) {
          try {
            peakTempBytes = Math.max(
              peakTempBytes,
              fs.statSync(path.join(process.env.TMP, job, 'render.mp4')).size,
            );
          } catch {}
        }
      };
      const sample = setInterval(sampleTemp, 100);
      let data;
      let exportSeconds;
      try {
        data = await win.webContents.executeJavaScript(
          '(async()=>{try{window.result=await bench.run(...' +
            params +
            ');return {events:result.events,size:result.blob.size,peakQueuedBytes:result.peakQueuedBytes,gaps:result.renderGaps,canvasFlashes:result.frames.slice(0,6),meanRenderMs:result.meanRenderMs,maxRenderMs:result.maxRenderMs,skippedTimelineFrames:result.skippedTimelineFrames}}catch(e){if(e.name==="AbortError")return {cancelled:true};if(String(e).includes("ENOSPC (QA)"))return {diskFull:true};throw e}})()',
          true,
        );
        exportSeconds = (Date.now() - started) / 1000;
      } finally {
        clearInterval(sample);
        fs.writeFileSync(stop, '');
        await monitored;
      }
      Object.assign(
        data,
        memory.trim() ? JSON.parse(memory) : { memoryUnavailable: true },
      );
      data.peakTempBytes = peakTempBytes;
      data.leftoverJobs = native
        ? fs
            .readdirSync(process.env.TMP)
            .filter((x) => x.startsWith('atlasfx-export-')).length
        : 0;
      if (data.leftoverJobs) throw Error('Temporal nativo sin limpiar');
      if (abort && !data.cancelled) throw Error('Cancelación fallida');
      if (fault !== Boolean(data.diskFull))
        throw Error('Resultado inesperado de escritura');
      if (!abort && !fault) {
        const file = path.join(work, item + '.mp4');
        const fd = fs.openSync(file, 'wx');
        try {
          for (let p = 0; p < data.size; p += 1048576) {
            const bytes = await win.webContents.executeJavaScript(
              'result.blob.slice(' +
                p +
                ',' +
                (p + 1048576) +
                ').arrayBuffer()',
            );
            fs.writeSync(fd, Buffer.from(bytes));
          }
        } finally {
          fs.closeSync(fd);
        }
        Object.assign(data, measure(file, duration));
        if (markers && !clockPattern)
          Object.assign(data, readMarks(decoder, file, duration));
      }
      if (
        !abort &&
        !fault &&
        (data.flashes !== duration ||
          data.sounds !== duration ||
          data.maxOffsetMs === null ||
          data.maxOffsetMs > 1000 / opts[0] ||
          (markers &&
            !clockPattern &&
            (data.backwards ||
              data.adjacentRepeats ||
              data.sourceFramesSeen < duration * opts[0])))
      )
        syncFailed = true;
      console.log(
        JSON.stringify({
          work,
          item,
          duration,
          exportSeconds,
          fps: opts[0],
          native,
          samplePixels,
          clockPattern,
          layers,
          ...data,
          elapsed: (Date.now() - started) / 1000,
        }),
      );
    }
    if (syncFailed)
      throw Error(
        'La salida incumple la sincronización o la integridad de cuadros del patrón.',
      );
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
