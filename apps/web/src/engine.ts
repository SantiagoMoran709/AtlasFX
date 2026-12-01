import {firstClipEndingAfter, cinemaHeight, fadeEnvelope, transitionNear, sourceSpan, SECOND, type CinemaSettings, type Asset, type Clip, type Project, type Track} from '@corte/core';
import type {MediaResource} from './media';
import {AudioGraph,silentLevels} from './audioGraph';
import {prepareAudio} from './scheduledAudio';
import {ChromaRenderer} from './chromaKey';
import {CinemaRenderer,cinemaGrade} from './cinemaRender';

import {drawTitle,type TitleViewport} from './titleRender';

const MAX_IDLE_MEDIA = 12;
const IDLE_MEDIA_MS = 2500;

/** The same compositor is used by preview and real-time browser export. */
export type ClipColorPreview = {id:string;color:NonNullable<Clip['color']>};

export class Compositor {
  private presentedVideo=new WeakMap<HTMLVideoElement,number>();
  private observeExportFrames(video:HTMLVideoElement,clipId:string){
    if(!this.scheduledBuffers || !video.requestVideoFrameCallback)return;
    const report:VideoFrameRequestCallback=(_now,frame)=>{
      if(this.elements.get(clipId)!==video)return;
      this.presentedVideo.set(video,frame.mediaTime);
      video.requestVideoFrameCallback(report);
    };
    video.requestVideoFrameCallback(report);
  }
  private elements = new Map<string,HTMLVideoElement|HTMLAudioElement|HTMLImageElement>();
  private urls = new Map<string,string>();
  private lastUsed = new Map<string, number>();
  private graph?:AudioGraph;
  private transitionCanvas?: HTMLCanvasElement;
  private chroma?: ChromaRenderer;
  private colorPreview?: ClipColorPreview;
  private cinema?: CinemaRenderer;
  private grade = '';
  private titleRatio:CinemaSettings['ratio']=0;
  private titleViewport?:TitleViewport;
  private measureTitles=false;
  readonly titleBounds=new Map<string,{x:number;y:number;rotation:number;left:number;top:number;width:number;height:number}>();
  private scheduledBuffers?:Map<string,AudioBuffer>;
  private failed = new Set<string>();
  private meterSample?: ReturnType<AudioGraph['levels']>;
  private meterSampleAt = -Infinity;
  private indexedProject?: Project;
  private projectClips = new Set<string>();
  private lastActive=new Set<string>();private pendingSeek=new Set<string>();private previousTime=0;private sourceMapping=new Map<string,string>();
  constructor(private canvas: HTMLCanvasElement,private onError?: (message:string)=>void,private silent=false,
    private invalidate?:()=>void,private frames?:ReadonlyMap<string,ImageBitmap>) {}
  async connectAudio(project:Project) {
    this.graph??=new AudioGraph(false);await this.graph.resume();await this.graph.prepareDucking(project);return this.graph.destination.stream;
  }
  async startPreviewAudio(project:Project){
    const graph=this.graph??=new AudioGraph(true,this.onError);
    await graph.resume();
    await graph.prepareDucking(project);
  }
  audioClock(){return this.graph?.context.currentTime;}
  async prepareExportAudio(p:Project,resources:Record<string,MediaResource>,signal:AbortSignal){if(this.graph)this.scheduledBuffers=await prepareAudio(this.graph.context,p,resources,signal);return !!this.scheduledBuffers;}
  startExportAudio(p:Project){return this.graph&&this.scheduledBuffers?this.graph.schedule(p,this.scheduledBuffers):this.audioClock();}
  async prepareFirstFrame(render:()=>void, signal:AbortSignal){
    // Rendering establishes the first clips and applies source-in seeks once metadata exists.
    const deadline=performance.now()+15000;
    while(true){
      signal.throwIfAborted();
      render();
      let ready=true;
      for(const id of this.lastActive){
        const el=this.elements.get(id);
        if(el instanceof HTMLMediaElement){
          if(el.error)throw new Error(el.error.message);
          ready &&= el.readyState>=2 && !el.seeking && !this.pendingSeek.has(id);
        }else if(el instanceof HTMLImageElement){
          ready &&= el.complete && el.naturalWidth>0;
        }
      }
      if(ready)return;
      if(performance.now()>deadline)throw new Error('No se pudo preparar el primer cuadro de la exportación.');
      await new Promise(resolve=>setTimeout(resolve,10));
    }
  }
  meterLevels=()=>{
    const now=performance.now();
    if(!this.meterSample||now-this.meterSampleAt>=1000/30){
      this.meterSample=this.graph?.levels()??silentLevels();
      this.meterSampleAt=now;
    }
    return this.meterSample;
  };
  previewBusVolume(id:string,value?:number){this.graph?.overrideBus(id,value);this.invalidate?.();}
  previewClipVolume(id:string,value?:number){this.graph?.overrideClip(id,value);this.invalidate?.();}
  previewVoiceBand(band:'body'|'clarity'|'deEss',value?:number){this.graph?.previewVoiceBand(band,value);}
  monitorVolume(value:number){this.graph?.setMonitorVolume(value);}
  render(project: Project, resources: Record<string, MediaResource>, at: number, playing: boolean, previewCinema?: CinemaSettings, colorPreview?: ClipColorPreview, titleViewport?:TitleViewport, measureTitles=false) {
    const ctx = this.canvas.getContext('2d')!;
    this.colorPreview=colorPreview;
    const cinema=previewCinema??project.settings.cinema;
    this.grade=cinemaGrade(cinema);
    this.titleRatio=cinema?.ratio??0;
    this.titleViewport=titleViewport;
    this.measureTitles=measureTitles;
    this.titleBounds.clear();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const needed = new Set<string>();
    const now = performance.now();
    const backwards = at < this.previousTime;
    this.previousTime = at;
    this.graph?.configure(project);

    // Track zero is the topmost layer.
    for (let i=project.tracks.length-1;i>=0;i--) {
      const track=project.tracks[i];
      if (!track.visible) continue;
      const index = firstClipEndingAfter(track.clips, at);
      const candidate = track.clips[index];
      const current = candidate && candidate.start <= at ? candidate : undefined;
      const cut = transitionNear(track, at, playing ? SECOND : 0);
      const prepare = (clip: Clip, sampleAt: number, advance: boolean) => {
        const asset = project.assets[clip.assetId];
        const resource = resources[asset.id];
        if (this.frames || asset.generated || (this.scheduledBuffers && track.kind === 'audio')) return;
        if (!resource) {
          if (this.elements.has(clip.id)) this.release(clip.id);
          return;
        }
        needed.add(clip.id);
        this.updateMedia(clip, track, asset, resource, sampleAt, at, advance, backwards, project.settings.fps);
        this.lastUsed.set(clip.id, now);
      };
      if (cut && cut.progress >= 0) {
        prepare(cut.from, at, playing);
        prepare(cut.to, at, playing);
        if (this.drawTransition(ctx, cut, at, project.settings.height)) continue;
      } else {
        if (cut && cut.to !== current) prepare(cut.to, cut.start, false);
        if (current) prepare(current, at, playing);
        if (playing && !cut && (!current || current.start + current.duration <= at + SECOND)) {
          const next = track.clips[index + (current ? 1 : 0)];
          if (next && next.start <= at + SECOND) prepare(next, next.start, false);
        }
      }
      if (current) this.drawClip(ctx, current, at, project.settings.height);
    }
    if(cinema){
      (this.cinema??=new CinemaRenderer()).draw(ctx,cinema,at);
    }
    if(this.indexedProject!==project){
      this.indexedProject=project;
      this.projectClips=new Set(project.tracks.flatMap(t=>t.clips.map(c=>c.id)));
    }
    const idle: {id: string; used: number}[] = [];
    for (const [id, element] of this.elements) {
      if (needed.has(id)) continue;
      const used = this.lastUsed.get(id) ?? 0;
      if (!this.projectClips.has(id) || now - used >= IDLE_MEDIA_MS) this.release(id);
      else {
        idle.push({id, used});
        if (element instanceof HTMLMediaElement) {
          element.pause();
          this.graph?.muteClip(id);
        }
      }
    }
    if (idle.length > MAX_IDLE_MEDIA) {
      idle.sort((a, b) => b.used - a.used);
      idle.slice(MAX_IDLE_MEDIA).forEach(({id}) => this.release(id));
    }
    this.lastActive = needed;
  }
  expireIdle(now:number){
    for(const [id,used] of this.lastUsed){
      if(!this.lastActive.has(id)&&now-used>=IDLE_MEDIA_MS)this.release(id);
    }
  }

  private updateMedia(clip: Clip, track: Track, asset: Asset, resource: MediaResource,
      sampleAt: number, at: number, playing: boolean, backwards: boolean, fps: number) {
    let element = this.elements.get(clip.id);
    if (element && this.urls.get(clip.id) !== resource.url) {
      this.release(clip.id);
      element = undefined;
    }
    if (!element) {
      element = asset.kind === 'image' ? new Image() : document.createElement(track.kind === 'audio' ? 'audio' : 'video');
      if (element instanceof HTMLMediaElement) {
        this.pendingSeek.add(clip.id);
        element.preload = 'auto';
        if (element instanceof HTMLVideoElement) element.playsInline = true;
      }
      if(this.invalidate)for(const event of ['load','loadedmetadata','loadeddata','seeked']){
        element.addEventListener(event,this.invalidate);
      }
      const failed=()=>{
        if(this.elements.get(clip.id)!==element||this.failed.has(clip.id))return;
        this.failed.add(clip.id);
        this.onError?.(`No se pudo decodificar «${asset.name}» en la pista «${track.name}» (clip en ${(clip.start/SECOND).toFixed(2)} s). Reubica el medio o conviértelo a un códec compatible.`);
      };
      element.addEventListener('error',failed);
      element.src = resource.url;
      this.elements.set(clip.id, element);
      if(element instanceof HTMLVideoElement)this.observeExportFrames(element,clip.id);
      this.urls.set(clip.id, resource.url);
    }
    if (!(element instanceof HTMLMediaElement)) return;
    const speed = clip.speed ?? 1;
    const raw = clip.sourceIn + sourceSpan(sampleAt - clip.start, speed);
    const lastFrame = asset.duration - Math.min(Math.round(SECOND / fps), Math.floor(asset.duration / 2));
    const advancing = playing && raw >= 0 && raw < asset.duration;
    const holdingEnd = raw >= asset.duration;
    const source = Math.max(0, holdingEnd ? lastFrame : raw) / SECOND;
    const mapping = `${clip.start}/${clip.sourceIn}/${speed}/${advancing}`;
    if (!this.lastActive.has(clip.id) || backwards || this.sourceMapping.get(clip.id) !== mapping) this.pendingSeek.add(clip.id);
    this.sourceMapping.set(clip.id, mapping);
    // Repeated seeks during playback interrupt audio. Seek at activation or when holding an edge frame.
    if (element.readyState >= 1 && (!advancing || this.pendingSeek.has(clip.id))) {
      const hasEndFrame = holdingEnd && element.readyState >= 2 && element.currentTime >= source - .008;
      if (!hasEndFrame && Math.abs(element.currentTime - source) > .008) element.currentTime = source;
      this.pendingSeek.delete(clip.id);
    }
    // Correct decoder start-up latency against scheduled export audio. Small
    // rate changes avoid repeatedly interrupting the decoder with seeks.
    let playbackRate = speed;
    if (this.scheduledBuffers && element instanceof HTMLVideoElement && advancing &&
        !element.paused && !element.seeking && element.readyState >= 2) {
      const presented=this.presentedVideo.get(element);
      const drift = source - (presented===undefined?element.currentTime:presented+.5/fps);
      if (Math.abs(drift) > .25) element.currentTime = source;
      else if (Math.abs(drift) > .25 / fps) {
        playbackRate = Math.min(16, Math.max(.0625, speed + Math.min(.2, Math.max(-.2, drift * 4))));
      }
    }
    const envelope = fadeEnvelope(clip, at);
    if (Math.abs(element.playbackRate - playbackRate) > .005) element.playbackRate = playbackRate;
    element.muted = this.silent || !!this.scheduledBuffers || !!clip.audioDetached;
    if (this.graph && !this.scheduledBuffers) {
      this.graph.attach(clip.id, element, track.id);
      this.graph.clipGain(clip.id, clip.volume, clip.audioDetached ? 0 : envelope);
    } else if (!this.graph) {
      element.volume = Math.min(1, (track.muted ? 0 : clip.volume) * (track.volume ?? 1) * envelope);
    }
    if (advancing && element.paused) void element.play().catch(() => {});
    else if (!advancing && !element.paused) element.pause();
  }

  private drawable(id: string) {
    if(this.frames)return this.frames.get(id);
    const element = this.elements.get(id);
    if (element instanceof HTMLVideoElement && element.readyState >= 2 && element.videoWidth) return element;
    if (element instanceof HTMLImageElement && element.complete && element.naturalWidth) return element;
    return undefined;
  }

  private drawClip(ctx: CanvasRenderingContext2D, clip: Clip, at: number, projectHeight: number, weight = 1) {
    const drawable = this.drawable(clip.id);
    if (!clip.title && !drawable) return;
    const {width, height} = this.canvas;
    const localTime = Math.max(clip.start, Math.min(at, clip.start + clip.duration - 1));
    ctx.save();
    ctx.globalAlpha = weight * clip.opacity * fadeEnvelope(clip, localTime);
    const color = this.colorPreview?.id===clip.id?this.colorPreview.color:clip.color;
    const correction = color ? `brightness(${2 ** color.exposure}) contrast(${color.contrast}) saturate(${color.saturation}) hue-rotate(${color.hue}deg)` : '';
    ctx.filter = [correction,this.grade].filter(Boolean).join(' ') || 'none';
    if (clip.title) {
      const title = clip.title;
      const size = title.size * height / projectHeight * clip.scale;
      const visible=title.preset?cinemaHeight(width,height,this.titleRatio):height;
      const crop=title.preset?this.titleViewport:undefined;
      const left=width*(crop?.x??0);
      const frameWidth=width*(crop?.width??1);
      const top=Math.max((height-visible)/2,height*(crop?.y??0));
      const bottom=Math.min((height+visible)/2,height*((crop?.y??0)+(crop?.height??1)));
      const x=left+frameWidth*title.x/100;
      const y=top+(bottom-top)*title.y/100;
      ctx.translate(x,y);
      ctx.rotate(clip.rotation*Math.PI/180);
      const scaleX=clip.scaleX??1;
      const scaleY=clip.scaleY??1;
      ctx.scale(scaleX,scaleY);
      const bounds=drawTitle(ctx,title,size,frameWidth,left+frameWidth-x,this.measureTitles);
      if(this.measureTitles&&bounds)this.titleBounds.set(clip.id,{x,y,rotation:clip.rotation,left:bounds.left*scaleX,
        top:bounds.top*scaleY,width:bounds.width*scaleX,height:bounds.height*scaleY});
    } else if (drawable) {
      const w = drawable instanceof HTMLVideoElement ? drawable.videoWidth : drawable instanceof ImageBitmap ? drawable.width : drawable.naturalWidth;
      const h = drawable instanceof HTMLVideoElement ? drawable.videoHeight : drawable instanceof ImageBitmap ? drawable.height : drawable.naturalHeight;
      const scale = Math.min(width / w, height / h) * clip.scale;
      if (clip.blurBackground) {
        const blur = Math.max(4, Math.min(width, height) * .025);
        const fill = Math.max((width + blur * 6) / w, (height + blur * 6) / h);
        ctx.save();
        ctx.filter = `blur(${blur}px) brightness(.72)`;
        ctx.drawImage(drawable, (width - w * fill) / 2, (height - h * fill) / 2, w * fill, h * fill);
        ctx.restore();
      }
      ctx.translate(width * (clip.x ?? 50) / 100, height * (clip.y ?? 50) / 100);
      ctx.rotate(clip.rotation * Math.PI / 180);
      const frame = clip.chromaKey?.enabled
        ? (this.chroma ??= new ChromaRenderer()).render(drawable, w, h, scale, clip.chromaKey)
        : drawable;
      const drawWidth=w*scale*(clip.scaleX??1);
      const drawHeight=h*scale*(clip.scaleY??1);
      ctx.drawImage(frame,-drawWidth/2,-drawHeight/2,drawWidth,drawHeight);
    }
    ctx.restore();
  }

  private drawTransition(ctx: CanvasRenderingContext2D, cut: NonNullable<ReturnType<typeof transitionNear>>, at: number, projectHeight: number) {
    if (!this.drawable(cut.from.id) || !this.drawable(cut.to.id)) return false;
    const {width, height} = this.canvas;
    if(cut.transition.kind==='dip'||cut.transition.kind==='flash'){
      const flash=cut.transition.kind==='flash';
      this.drawClip(ctx,cut.progress<.5?cut.from:cut.to,at,projectHeight);
      ctx.save();
      ctx.fillStyle=flash?'#fff2df':'#000';
      ctx.globalAlpha=Math.sin(Math.PI*cut.progress)**2;
      ctx.fillRect(0,0,width,height);
      ctx.restore();
      return true;
    }
    if (cut.transition.kind === 'wipe') {
      const boundary = Math.round(width * cut.progress);
      for (const [clip, x, w] of [[cut.to, 0, boundary], [cut.from, boundary, width - boundary]] as const) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, 0, w, height);
        ctx.clip();
        this.drawClip(ctx, clip, at, projectHeight);
        ctx.restore();
      }
      return true;
    }
    const scratch = this.transitionCanvas ??= document.createElement('canvas');
    if (scratch.width !== width) scratch.width = width;
    if (scratch.height !== height) scratch.height = height;
    const blend = scratch.getContext('2d')!;
    blend.clearRect(0, 0, width, height);
    blend.globalCompositeOperation = 'lighter';
    this.drawClip(blend, cut.from, at, projectHeight, 1 - cut.progress);
    this.drawClip(blend, cut.to, at, projectHeight, cut.progress);
    ctx.drawImage(scratch, 0, 0);
    return true;
  }
  private release(id:string){const el=this.elements.get(id);this.elements.delete(id);this.failed.delete(id);if(el instanceof HTMLMediaElement){el.pause();el.removeAttribute('src');el.load();}this.graph?.release(id);this.urls.delete(id);this.lastUsed.delete(id);this.pendingSeek.delete(id);this.sourceMapping.delete(id);}
  dispose(){for(const id of this.elements.keys())this.release(id);this.graph?.dispose();this.chroma?.dispose();this.cinema?.dispose();}
}
