import { seconds, uid, type Asset, type Kind } from '@corte/core';
import { readMp4Metadata } from './mp4Metadata';

export interface ImportFile {
  name: string;
  size: number;
  type: string;
  sourceUrl?: string;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface MediaResource {
  url: string;
  thumbnail?: string;
  videoPreview?: string;
  legacyFirstFrame?: string;
  hasAudio?: boolean;
  blob: Pick<Blob, 'size' | 'arrayBuffer'>;
}

export function waitMedia(
  el: HTMLMediaElement,
  event = 'loadedmetadata',
  timeoutMs = 15_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => finish(new Error('El medio tardó demasiado en cargar.')),
      timeoutMs,
    );
    function finish(error?: Error) {
      clearTimeout(timeout);
      el.removeEventListener(event, ready);
      el.removeEventListener('error', failed);
      if (error) reject(error);
      else resolve();
    }
    const ready = () => finish();
    const failed = () =>
      finish(
        new Error(
          'No se pudo decodificar el archivo. Comprueba el códec y que el archivo esté completo.',
        ),
      );
    el.addEventListener(event, ready, { once: true });
    el.addEventListener('error', failed, { once: true });
  });
}

function thumbnail(frame: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = Math.max(1, Math.round((240 * height) / width));
  canvas.getContext('2d')!.drawImage(frame, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
}

export function videoThumbnailSignatures(
  assets: Record<string, Asset>,
  resources: Record<string, MediaResource>,
): Set<string> {
  const signatures = new Set<string>();
  for (const asset of Object.values(assets)) {
    if (asset.kind !== 'video') continue;
    const resource = resources[asset.id];
    for (const url of [resource?.videoPreview, resource?.legacyFirstFrame]) {
      if (url) signatures.add(url.slice(url.indexOf(',') + 1));
    }
  }
  return signatures;
}

export function isLegacyThumbnailName(name: string) {
  return /^download(?: ?\(\d+\))?\.jpe?g$/i.test(name);
}

export async function isVideoThumbnailCopy(
  name: string,
  blob: Blob,
  signatures: Set<string>,
) {
  if (!isLegacyThumbnailName(name)) return false;
  const encodedLength = Math.ceil(blob.size / 3) * 4;
  if (![...signatures].some((signature) => signature.length === encodedLength))
    return false;
  const buffer = await blob.arrayBuffer().catch(() => undefined);
  if (!buffer) return false;
  const data = new Uint8Array(buffer);
  let binary = '';
  for (const byte of data) binary += String.fromCharCode(byte);
  return signatures.has(btoa(binary));
}

export async function importMedia(
  file: ImportFile,
  checkLegacyThumbnails = false,
): Promise<{ asset: Asset; resource: MediaResource }> {
  const name = file.name;
  const kind: Kind =
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(name)
      ? 'image'
      : file.type.startsWith('audio/') ||
          /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(name)
        ? 'audio'
        : 'video';
  if (
    !/^(video|audio|image)\//.test(file.type) &&
    !/\.(mp4|mov|mkv|webm|m4v|mp3|wav|m4a|ogg|aac|flac|png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(
      name,
    )
  ) {
    throw new Error('Elige un video, audio o imagen.');
  }
  const metadata =
    kind !== 'image' &&
    (/\.(mp4|mov|m4v|m4a)$/i.test(name) ||
      /^(video|audio)\/(mp4|quicktime)$/.test(file.type))
      ? await readMp4Metadata(file).catch(() => undefined)
      : undefined;
  const url = file.sourceUrl || URL.createObjectURL(file as File);
  try {
    const asset: Asset = {
      id: uid(),
      name,
      kind,
      duration: seconds(5),
      mime: file.type,
    };
    if (metadata) asset.metadata = metadata;
    let preview: string | undefined;
    let videoPreview: string | undefined;
    let legacyFirstFrame: string | undefined;
    if (asset.kind === 'image') {
      const image = new Image();
      image.src = url;
      await image.decode();
      asset.width = image.naturalWidth;
      asset.height = image.naturalHeight;
      preview = thumbnail(image, asset.width, asset.height);
    } else {
      const el = document.createElement(
        asset.kind === 'audio' ? 'audio' : 'video',
      );
      try {
        el.preload = 'metadata';
        const ready = waitMedia(
          el,
          'loadedmetadata',
          file.size >= 128 * 1024 * 1024 ? 60000 : 15000,
        );
        el.src = url;
        await ready;
        if (el.duration === Infinity && /webm/i.test(file.type || name)) {
          const seeked = waitMedia(el, 'seeked', 4000);
          el.currentTime = Number.MAX_SAFE_INTEGER;
          await seeked;
        }
        if (!Number.isFinite(el.duration) || el.duration <= 0) {
          throw new Error('No se pudo leer la duración del archivo.');
        }
        asset.duration = Math.max(1, seconds(el.duration));
        if (el instanceof HTMLVideoElement && el.videoWidth && el.videoHeight) {
          asset.width = el.videoWidth;
          asset.height = el.videoHeight;
          // A preview is optional. Import must succeed when metadata is valid.
          try {
            el.preload = 'auto';
            if (el.readyState < 2) await waitMedia(el, 'loadeddata', 3000);
            videoPreview = thumbnail(el, asset.width, asset.height);
            if (checkLegacyThumbnails) legacyFirstFrame = videoPreview;
            if (el.duration >= 0.5) {
              const seeked = waitMedia(el, 'seeked', 2000);
              el.currentTime = checkLegacyThumbnails
                ? el.duration * 0.1
                : Math.min(3, el.duration * 0.1);
              try {
                await seeked;
                videoPreview = thumbnail(el, asset.width, asset.height);
              } catch {
                // Keep the first frame if seeking fails.
              }
            }
          } catch {
            // The browser may take longer to decode a frame from a large source.
          }
        }
      } finally {
        el.removeAttribute('src');
        el.load();
      }
    }
    return {
      asset,
      resource: {
        url,
        thumbnail: preview,
        videoPreview,
        legacyFirstFrame,
        blob: file,
        hasAudio: metadata?.hasAudio,
      },
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
