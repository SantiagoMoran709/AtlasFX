import {
  addTitle,
  addSubtitles,
  DEFAULT_CINEMA,
  createProject,
  createClip,
  createTrack,
  seconds,
  type Asset,
  type Project,
} from '../../packages/core/src';
import {
  renderFrames,
  type FrameBridge,
} from '../../apps/web/src/deterministicRender';

export function scenario(
  duration: number,
  fps: number,
  width: number,
  height: number,
  layers: boolean,
  tools = false,
) {
  const project = createProject('Prueba privada 2C');
  Object.assign(project.settings, { fps, width, height });
  const original: Asset = {
    id: crypto.randomUUID(),
    kind: 'video',
    name: 'Patrón',
    mime: 'video/mp4',
    duration: seconds(5),
    width: 320,
    height: 180,
    metadata: { hasAudio: true, hasVideo: true },
  };
  project.assets[original.id] = original;
  const second = {
    ...original,
    id: crypto.randomUUID(),
    name: 'Segundo medio',
  };
  if (layers) project.assets[second.id] = second;
  const audio = createTrack('audio', 'Audio independiente');
  const video = project.tracks[0];
  for (let start = 0; start < duration; start += 5) {
    const clip = createClip(original, seconds(start));
    audio.clips.push({ ...clip, id: crypto.randomUUID(), audioOnly: true });
    video.clips.push({ ...clip, audioDetached: true });
    if (layers) {
      video.clips.at(-1)!.duration = seconds(2);
      const next = {
        ...clip,
        id: crypto.randomUUID(),
        assetId: second.id,
        sourceIn: seconds(2),
        start: seconds(start + 2),
        duration: seconds(3),
        audioDetached: true as const,
      };
      video.clips.push(next);
      (video.transitions ??= []).push({
        from: clip.id,
        to: next.id,
        kind: 'dissolve',
        duration: seconds(0.2),
      });
    }
  }
  if (layers) {
    const overlay = createTrack('video', 'Superposición');
    overlay.clips = video.clips
      .filter((c) => c.assetId === second.id)
      .map((c) => ({
        ...c,
        id: crypto.randomUUID(),
        scale: 0.2,
        x: 82,
        y: 78,
      }));
    project.tracks.unshift(overlay);
  }
  project.tracks.push(audio);
  if (tools) {
    project.settings.cinema = {
      ...DEFAULT_CINEMA,
      look: 'warm',
      intensity: 0.65,
      grain: 0.08,
      vignette: 0.25,
    };
    const overlay = project.tracks[0].clips[0];
    overlay.opacity = 0.65;
    overlay.rotation = 7;
    overlay.color = { exposure: 0.2, contrast: 1.1, saturation: 1.12, hue: 8 };
    overlay.chromaKey = {
      enabled: true,
      color: '#00ff00',
      tolerance: 0.24,
      softness: 0.13,
      spill: 0.2,
    };
    project.settings.masterVolume = 0.85;
    project.settings.audioMix = {
      voiceTrackId: audio.id,
      musicTrackId: video.id,
      eqEnabled: true,
      body: 3,
      clarity: 2,
      deEss: -2,
      ducking: true,
    };
    return addSubtitles(
      addTitle(project, 0, crypto.randomUUID(), 'opening', { text: 'ATLAS' }),
      [
        {
          start: seconds(2),
          duration: seconds(2),
          text: 'Prueba de fidelidad',
        },
      ],
    );
  }
  return project;
}
export function render(project: Project, id: string) {
  const ipc = (
    window as unknown as {
      deterministicFrames: {
        select: (
          id: string,
          ...args: Parameters<FrameBridge['select']>
        ) => ReturnType<FrameBridge['select']>;
        write: (
          id: string,
          ...args: Parameters<FrameBridge['write']>
        ) => Promise<void>;
      };
    }
  ).deterministicFrames;
  return renderFrames(project, {
    select: (list) => ipc.select(id, list),
    write: (index, bytes) => ipc.write(id, index, bytes),
  });
}
