import {
  endTime,
  firstClipEndingAfter,
  frameToTime,
  sourceSpan,
  transitionNear,
  SECOND,
  type Project,
} from '@corte/core';
import { Compositor } from './engine';

export interface FrameBridge {
  select(
    requests: { id: string; asset: string; at: number }[],
  ): Promise<(Uint8Array | null)[]>;
  write(index: number, bytes: ArrayBuffer): Promise<void>;
}

export async function renderFrames(project: Project, bridge: FrameBridge) {
  const { width, height, fps } = project.settings;
  const count = Math.ceil((endTime(project) * fps) / SECOND);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const rendered = new Map<string, Blob>();
  let renderedBytes = 0;
  const images = new Map<string, ImageBitmap>();
  const compositor = new Compositor(canvas, undefined, true, undefined, images);
  try {
    for (let index = 0; index < count; index++) {
      const at = frameToTime(index, fps);
      const requests = [];
      let reusable = !project.settings.cinema;
      for (const track of project.tracks) {
        if (!track.visible || track.kind === 'audio') continue;
        const cut = transitionNear(track, at);
        if (cut) reusable = false;
        const current = track.clips[firstClipEndingAfter(track.clips, at)];
        const clips = cut
          ? [cut.from, cut.to]
          : current && current.start <= at
            ? [current]
            : [];
        for (const clip of clips) {
          const asset = project.assets[clip.assetId];
          if (asset.generated || clip.title) reusable = false;
          if (asset.generated || clip.audioOnly) continue;
          if (
            clip.color ||
            clip.chromaKey ||
            clip.blurBackground ||
            clip.rotation ||
            clip.opacity !== 1 ||
            clip.scale !== 1 ||
            clip.scaleX !== undefined ||
            clip.scaleY !== undefined ||
            clip.x !== undefined ||
            clip.y !== undefined ||
            clip.fadeIn ||
            clip.fadeOut
          )
            reusable = false;
          const source =
            clip.sourceIn + sourceSpan(at - clip.start, clip.speed ?? 1);
          requests.push({
            id: clip.id,
            asset: asset.id,
            at: Math.max(0, Math.min(source, asset.duration - 1)),
          });
        }
      }
      const key =
        reusable && requests.length === 1
          ? requests[0].asset + '@' + requests[0].at
          : undefined;
      const cached = key ? rendered.get(key) : undefined;
      if (cached) {
        await bridge.write(index, await cached.arrayBuffer());
        continue;
      }
      const active = new Set(requests.map((r) => r.id));
      for (const [id, img] of images)
        if (!active.has(id)) {
          img.close();
          images.delete(id);
        }
      const frames = await bridge.select(requests);
      for (const [i, bytes] of frames.entries()) {
        if (!bytes) continue;
        const id = requests[i].id;
        images.get(id)?.close();
        images.set(
          id,
          await createImageBitmap(
            new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
          ),
        );
      }
      compositor.render(project, {}, at, false);
      const png = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(Error('Falló la composición'))),
          'image/png',
        ),
      );
      if (key && png.size <= 12 * 1024 * 1024) {
        while (
          rendered.size >= 512 ||
          renderedBytes + png.size > 12 * 1024 * 1024
        ) {
          const oldest = rendered.keys().next().value!;
          renderedBytes -= rendered.get(oldest)!.size;
          rendered.delete(oldest);
        }
        rendered.set(key, png);
        renderedBytes += png.size;
      }
      await bridge.write(index, await png.arrayBuffer());
    }
    return count;
  } finally {
    for (const img of images.values()) img.close();
    compositor.dispose();
  }
}
