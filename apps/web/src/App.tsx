import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Film,Music2,Image as ImageIcon,FolderOpen,Upload,Plus,Play,Pause,SkipBack,SkipForward,Maximize,Minimize,Download,ChevronRight,Search,Save,House,X,Check,LoaderCircle,Clapperboard,Link2,AlertCircle,Volume2,VolumeX} from 'lucide-react';
import {TITLE_FONTS,cinemaHeight,fadeEnvelope,addAudioTrack,addVideoTrack,deleteTrack,createProject,createClip,addTitle,canDetachAudio,detachAudio,addClip,createTrack,edit,findClip,splitClip,deleteClip,endTime,parseProject,serialize,SECOND,frameToTime,timeToFrame,duplicateClip,rippleDelete,closeGaps,trimAt,joinNext,copyClip,pasteClip,moveClip,trimClip,setClipProps,uid,type CinemaSettings,type TitlePreset,type Clip,type ClipClipboard,type Project,type Kind} from '@corte/core';
import {Timeline,timecode} from './Timeline';
import {DEFAULT_TIMELINE_ZOOM,stepTimelineZoom} from './timelineZoom';
import {Inspector} from './Inspector';
import {TransitionDialog} from './TransitionDialog';
import {AudioMixer,MasterMeter} from './AudioMixer';
import {QuickColorFilters} from './ColorPanel';
import {CinemaPanel,CinemaFraming,CinemaGuides,type CinemaGuide} from './CinemaPanel';
import {ChromaControls} from './ChromaControls';
import {MenuBar,type EditorMenu} from './MenuBar';
import {WorkspaceDialog,type DialogMode} from './WorkspaceDialog';
import {ContentTools,CONTENT_SECTIONS,makeGraphic,type ContentSection,type Graphic,type Placement} from './ContentTools';
import {useViewport} from './useViewport';
import {WorkspaceDivider} from './WorkspaceDivider';
import {SourceMonitor} from './SourceMonitor';
import {ProjectBrowser} from './ProjectBrowser';
import {loadViewPreferences,saveViewPreferences} from './preferences';
import {useEditor} from './store';
import {importMedia,isVideoThumbnailCopy,videoThumbnailSignatures,type MediaResource} from './media';
import {Compositor,type ClipColorPreview} from './engine';
import * as storage from './storage';
import {ProjectSave} from './projectSave';
import {exportVideo,formats,exportFrames,exportSourceSize,getExportLayout,drawExportFrame,type ExportFit,type ExportFrame} from './exporter';
import {RenderPreview,type RenderReview} from './RenderPreview';
import {ExportFramingPreview} from './ExportFramingPreview';
import {TextPresets} from './TextPresets';
import {SubtitleDialog} from './SubtitleDialog';

const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
declare global {
  interface Window {
    atlasfxWindow?: {onCloseRequested: (save: () => Promise<boolean>) => () => void};
  }
}
const resolutionOptions=[{label:'1080p · Full HD',width:1920,height:1080},{label:'720p · HD',width:1280,height:720},{label:'480p · Compacto',width:854,height:480}];
export function App(){
  const {h,selected,select,apply,undo,redo,open,message,error}=useEditor();const p=h.present;
  const [resources,setResources]=useState<Record<string,MediaResource>>({});
  const [importStatus,setImportStatus]=useState('');
  const [projectPath,setProjectPath]=useState('');const [playing,setPlaying]=useState(false);const [zoom,setZoom]=useState(DEFAULT_TIMELINE_ZOOM);
  const [tab,setTab]=useState<'all'|Kind>('all');const [query,setQuery]=useState('');const [busy,setBusy]=useState(false);const [saved,setSaved]=useState('Guardado');const [initialized,setInitialized]=useState(false);
  const [home,setHome]=useState(true);const [createOnHome,setCreateOnHome]=useState(false);const [recent,setRecent]=useState<Project[]>([]);const [exportOpen,setExportOpen]=useState(false);const [progress,setProgress]=useState<number|null>(null);
  const [exportFrameId,setExportFrameId]=useState('project');
  const [exportFit,setExportFit]=useState<ExportFit>();
  function changeOutputSize(id:string){
    setExportFrameId(id);
    setExportFit(undefined);
  }
  const exportFrame=exportFrames.find(frame=>frame.id===exportFrameId);
  const frame=useMemo<ExportFrame|undefined>(()=>exportFrame?{...exportFrame,fit:exportFit??exportFrame.fit}:undefined,[exportFrame,exportFit]);
  const [exportResolution,setExportResolution]=useState(0);const [exportFps,setExportFps]=useState(30);const [exportQuality,setExportQuality]=useState(12_000_000);const [exportFormat,setExportFormat]=useState(0);
  const exportSize=useMemo(()=>exportSourceSize(p,resolutionOptions[exportResolution],frame),[p,exportResolution,frame]);
  const [renderReview,setRenderReview]=useState<RenderReview>();
  const [exportNotice,setExportNotice]=useState('');const [exportName,setExportName]=useState(p.name);const [success,setSuccess]=useState('');
  const [transitionSelection,setTransitionSelection]=useState<string>();
  const [sourceId,setSourceId]=useState<string>();const [libraryVisible,setLibraryVisible]=useState(true);const [dualView,setDualView]=useState(()=>loadViewPreferences().dualMonitor);
  const importedAssets=Object.values(p.assets).filter(asset=>!asset.generated);
  const sourceAsset=p.assets[sourceId??'']??importedAssets[0];
  const previousMonitorGain=useRef(1);const [viewerZoom,setViewerZoom]=useState<'fit'|number>('fit');const [monitorGain,setMonitorGain]=useState(1);const [dockTab,setDockTab]=useState<'inspector'|'audio'|'effects'|'transform'>('inspector');const [cinemaGuide,setCinemaGuide]=useState<CinemaGuide>('none');const [metersVisible,setMetersVisible]=useState(true);const [workspaceDialog,setWorkspaceDialog]=useState<DialogMode>();
  const [effectsGroup,setEffectsGroup]=useState<'color'|'chroma'>('color');
  const showEffects=(group:'color'|'chroma'='color')=>{setEffectsGroup(group);setDockTab('effects');};
  const clipColorPreview=useRef<ClipColorPreview>();
  const previewClipColor=useCallback((value?:ClipColorPreview)=>{clipColorPreview.current=value;},[]);
  const cinemaPreview=useRef<CinemaSettings>();
  const previewCinema=useCallback((value?:CinemaSettings)=>{cinemaPreview.current=value;},[]);
  const [trackToDelete,setTrackToDelete]=useState<string>();
  const [subtitleOpen,setSubtitleOpen]=useState(false);
  const [contentSection,setContentSection]=useState<ContentSection>();const [looping,setLooping]=useState(false);const [hasClipboard,setHasClipboard]=useState(false);const clipboard=useRef<ClipClipboard>();
  const [recoveryOptions,setRecoveryOptions]=useState<Project[]>();
  const fileInput=useRef<HTMLInputElement>(null);const projectInput=useRef<HTMLInputElement>(null);const relinkInput=useRef<HTMLInputElement>(null);const relinkId=useRef<string>();
  const canvas=useRef<HTMLCanvasElement>(null);const playerWrap=useRef<HTMLDivElement>(null);const lowerWorkspace=useRef<HTMLDivElement>(null);const playhead=useRef<HTMLDivElement>(null);const timeLabel=useRef<HTMLSpanElement>(null);
  const programViewer=useRef<HTMLDivElement>(null);
  const [viewerExpanded,setViewerExpanded]=useState(false);
  useEffect(()=>{
    const sync=()=>setViewerExpanded(document.fullscreenElement===programViewer.current);
    document.addEventListener('fullscreenchange',sync);
    return()=>document.removeEventListener('fullscreenchange',sync);
  },[]);
  async function toggleExpandedViewer(){
    const viewer=programViewer.current;
    if(!viewer)return;
    try{
      if(document.fullscreenElement===viewer)await document.exitFullscreen();
      else await viewer.requestFullscreen();
    }catch{
      message('No se pudo cambiar el tamaño del visor.');
    }
  }
  const viewportSize=useViewport(playerWrap);
  const activeViewerZoom=viewerExpanded?'fit':viewerZoom;
  const fitViewer=activeViewerZoom==='fit';
  const framedCanvas=useRef<HTMLCanvasElement>(null);
  const viewerLayout=useMemo(()=>frame?getExportLayout(p,exportSize,frame):undefined,[p,exportSize,frame]);
  const viewerSize=viewerLayout??p.settings;
  const portraitViewer=viewerSize.height>viewerSize.width;
  const canvasScale=fitViewer?Math.min(viewportSize.width/viewerSize.width,viewportSize.height/viewerSize.height):activeViewerZoom;
  const displaySize={width:viewerSize.width*canvasScale,height:viewerSize.height*canvasScale};
  const assetDragActive=useRef(false);
  const timeRef=useRef(0);const stateRef=useRef({p,resources,playing,zoom,monitorGain,looping,exportOpen,viewerLayout,selected});stateRef.current={p,resources,playing,zoom,monitorGain,looping,exportOpen,viewerLayout,selected};const engine=useRef<Compositor>();const abort=useRef<AbortController>();const generation=useRef(0);const booted=useRef(false);
  const titleSelection=useRef<HTMLDivElement>(null);
  const positionPreview=useRef<{base:Project; project:Project}>();
  const positionDrag=useRef<{pointer:number; base:Project; clip:Clip; trackIndex:number; handle?:string; centerX:number; centerY:number; boxWidth:number; boxHeight:number; startX:number; startY:number; width:number; height:number}>();
  const projectOperation=useRef(false);
  const [projectSave]=useState(()=>new ProjectSave(storage.saveProject,(status,error)=>{
    setSaved(status);
    if(status==='Sin guardar')message(`No se pudo guardar el proyecto: ${errorText(error)}`);
  }));
  const [nativeExport,setNativeExport]=useState(false);
  useEffect(()=>{
    void window.atlasfxFFmpeg?.available().then(setNativeExport).catch(()=>{});
  },[]);
  const availableFormats=formats(nativeExport);const duration=endTime(p);const clip=selected?findClip(p,selected):undefined;
  const keyedClip=clip&&!clip.audioOnly&&p.assets[clip.assetId].kind!=='audio'&&!p.assets[clip.assetId].generated?clip:undefined;
  const pendingPlayback=useRef<symbol>();
  const stop=useCallback(()=>{
    pendingPlayback.current=undefined;
    setPlaying(false);
  },[]);
  const seek=useCallback((at:number)=>{
    stop();
    timeRef.current=Math.max(0,Math.min(endTime(stateRef.current.p),Math.round(at)));
  },[stop]);
  const play=useCallback(async()=>{
    if(progress!==null||pendingPlayback.current||stateRef.current.playing)return;
    const project=stateRef.current.p;
    const end=endTime(project);
    if(!end){
      message('Agrega un medio a la línea de tiempo para reproducir.');
      return;
    }
    const request=Symbol();
    pendingPlayback.current=request;
    try{
      await engine.current?.startPreviewAudio(project);
      if(pendingPlayback.current!==request)return;
      if(timeRef.current>=end)timeRef.current=0;
      setPlaying(true);
    }catch(error){
      if(pendingPlayback.current===request)message(errorText(error));
    }finally{
      if(pendingPlayback.current===request)pendingPlayback.current=undefined;
    }
  },[progress,message]);
  const toggle=useCallback(()=>{
    if(stateRef.current.playing||pendingPlayback.current)stop();
    else void play();
  },[play,stop]);
  function removeTrack(id:string,confirmed=false){
    const project=useEditor.getState().h.present;
    const track=project.tracks.find(item=>item.id===id);
    if(!track||track.locked)return;
    stop();
    if(track.clips.length&&!confirmed){setTrackToDelete(id);return;}
    apply(current=>deleteTrack(current,id));
    if(track.clips.some(item=>item.id===selected))select();
    setTrackToDelete(undefined);
  }
  const deletingTrack=p.tracks.find(track=>track.id===trackToDelete);
  const split=useCallback(()=>{stop();const s=useEditor.getState();if(s.selected)s.apply(d=>splitClip(d,s.selected!,timeRef.current));},[stop]);
  const remove=useCallback(()=>{stop();const s=useEditor.getState();if(s.selected){s.apply(d=>deleteClip(d,s.selected!));s.select();}},[stop]);
  const saveFile=useCallback(()=>{try{storage.download(new Blob([serialize(stateRef.current.p)],{type:'application/json'}),`${stateRef.current.p.name}.vedit`);setSuccess('Proyecto .vedit guardado.');}catch(e){message(errorText(e));}},[message]);
  async function refreshRecent(){
    const {projects,skipped}=await storage.listProjects();
    setRecent(projects);
    if(skipped)message(`Hay ${skipped} proyecto(s) incompatibles o dañados. Sus registros se conservaron.`);
    return projects;
  }
  function adoptProject(next:Project,persist=false){
    setProjectPath('');
    void storage.projectLocation(next.id).then(location=>{if(useEditor.getState().h.present.id===next.id)setProjectPath(location??'');}).catch(()=>{});
    open(next);
    projectSave.reset(persist?undefined:next);
    if(persist)projectSave.schedule(next);
  }
  async function loadProject(next:Project,showEditor=true,persist=false){
    if(projectOperation.current||busy)return;
    projectOperation.current=true;
    setBusy(true);
    stop();
    try{
      try { await projectSave.flush(); } catch { return; }
      if(showEditor&&!persist&&next.id===useEditor.getState().h.present.id){
        setHome(false);setCreateOnHome(false);return;
      }
      const gen=++generation.current;
      adoptProject(next,persist);
      timeRef.current=0;
      setResources({});
      if(showEditor){setHome(false);setCreateOnHome(false);}
      const loaded:Record<string,MediaResource>={};
      for(const asset of Object.values(next.assets)){
        if(asset.generated)continue;
        try{
          const blob=await storage.loadMedia(asset.id);
          if(!blob)continue;
          const media=await importMedia(blob instanceof Blob?new File([blob],asset.name,{type:asset.mime||blob.type}):blob);
          if(gen!==generation.current){URL.revokeObjectURL(media.resource.url);return;}
          loaded[asset.id]=media.resource;
        }catch{/* Missing media can be relinked from the library. */}
      }
      setResources(loaded);
    }catch(e){message(errorText(e));}finally{projectOperation.current=false;setBusy(false);}
  }
  async function createNamedProject(name:string){
    if(projectOperation.current||busy)return false;
    const next=createProject(name);
    try{
      await projectSave.flush();
      const location=await storage.chooseProjectLocation(next);
      if(!location)return false;
      await loadProject(next,true,true);
      return useEditor.getState().h.present.id===next.id;
    }catch(error){
      throw new Error(`No se pudo crear el proyecto. ${errorText(error)}`);
    }
  }
  useEffect(()=>useEditor.subscribe((next,previous)=>{
    const current=next.h.present;
    if(current!==previous.h.present&&current.id===previous.h.present.id)projectSave.schedule(current);
  }),[projectSave]);
  useEffect(()=>{
    if(booted.current)return;booted.current=true;
    void refreshRecent().then(async projects=>{if(projects.length)await loadProject(projects[0],false);}).catch(e=>message(`No se pudieron cargar los proyectos: ${errorText(e)}`)).finally(()=>setInitialized(true));
  },[message]);
  useEffect(()=>{
    function saveOnHide(){
      if(document.visibilityState==='hidden')void projectSave.flush().catch(()=>{});
    }
    function beforeUnload(event:BeforeUnloadEvent){
      if(!projectSave.dirty)return;
      void projectSave.flush().catch(()=>{});
      event.preventDefault();
      event.returnValue='';
    }
    const unsubscribe=window.atlasfxWindow?.onCloseRequested(async()=>{
      try { await projectSave.flush();return true; } catch { return false; }
    });
    document.addEventListener('visibilitychange',saveOnHide);
    window.addEventListener('beforeunload',beforeUnload);
    return()=>{
      unsubscribe?.();
      document.removeEventListener('visibilitychange',saveOnHide);
      window.removeEventListener('beforeunload',beforeUnload);
    };
  },[projectSave]);
  const previousResources=useRef<Record<string,MediaResource>>({});
  useEffect(()=>{for(const [id,r] of Object.entries(previousResources.current)){if(resources[id]?.url!==r.url)URL.revokeObjectURL(r.url);}previousResources.current=resources;},[resources]);
  useEffect(()=>{
    if(!canvas.current)return;
    let dirty=true;
    const invalidate=()=>{dirty=true;};
    document.fonts.addEventListener('loadingdone',invalidate);
    engine.current=new Compositor(canvas.current,message,false,invalidate);
    let frame=0;let last=performance.now();let lastAudio:number|undefined;let exportWasOpen=false;
    let drawn:typeof stateRef.current|undefined;
    let drawnPosition:Project|undefined;
    let drawnTime=-1;
    let drawnCinema:CinemaSettings|undefined;
    let drawnColor:ClipColorPreview|undefined;
    let idleCheckAt=0;
    const tick=(now:number)=>{const s=stateRef.current;const dt=now-last;last=now;
      if(s.exportOpen&&exportWasOpen){frame=requestAnimationFrame(tick);return;}
      if(exportWasOpen)dirty=true;
      exportWasOpen=s.exportOpen;
      const end=endTime(s.p);
      const clock=engine.current?.audioClock();const elapsed=s.playing&&clock!==undefined&&lastAudio!==undefined?Math.max(0,clock-lastAudio)*1000:dt;lastAudio=s.playing?clock:undefined;
      if(s.playing){timeRef.current=Math.min(end,timeRef.current+Math.round(elapsed*1000));if(timeRef.current>=end){if(s.looping&&end>0)timeRef.current=0;else setPlaying(false);}}else if(timeRef.current>end)timeRef.current=end;
      if(canvas.current&&(canvas.current.width!==s.p.settings.width||canvas.current.height!==s.p.settings.height)){canvas.current.width=s.p.settings.width;canvas.current.height=s.p.settings.height;dirty=true;}
      const at=timeRef.current;
      if(drawn?.monitorGain!==s.monitorGain||s.playing)engine.current?.monitorVolume(s.monitorGain);
      const position=positionPreview.current?.base===s.p ? positionPreview.current.project : undefined;
      if(drawn?.selected!==s.selected||drawn?.viewerLayout!==s.viewerLayout||drawnPosition!==position||dirty||s.playing||drawn?.playing||drawn?.p!==s.p||drawn?.resources!==s.resources||
          drawnTime!==at||drawnCinema!==cinemaPreview.current||drawnColor!==clipColorPreview.current){
        dirty=false;
        drawnCinema=cinemaPreview.current;
        drawnColor=clipColorPreview.current;
        drawnPosition=position;
        const layout=s.viewerLayout;
        const project=position??s.p;
        const renderProject=layout&&project!==s.p?{...project,settings:layout.renderProject.settings}:layout?.renderProject??project;
        engine.current?.render(renderProject,s.resources,at,s.playing,drawnCinema,drawnColor,layout?.titleViewport,!s.playing);
        const bounds=s.selected?engine.current?.titleBounds.get(s.selected):undefined;
        const selection=titleSelection.current;
        if(selection&&canvas.current){
          selection.hidden=!bounds||s.p.tracks.some(track=>track.locked&&track.clips.some(c=>c.id===s.selected));
          if(bounds){
            const {width,height}=canvas.current;
            const scaleX=layout?layout.destination.width/layout.width:1;
            const scaleY=layout?layout.destination.height/layout.height/layout.sourceHeight:1;
            selection.style.left=`${100*((layout?layout.destination.x/layout.width:0)+bounds.x/width*scaleX)}%`;
            selection.style.top=`${100*((layout?layout.destination.y/layout.height:0)+(bounds.y/height-(layout?.sourceTop??0))*scaleY)}%`;
            selection.style.width=`${100*bounds.width/width*scaleX}%`;
            selection.style.height=`${100*bounds.height/height*scaleY}%`;
            selection.style.setProperty('--box-left',`${100*bounds.left/bounds.width}%`);
            selection.style.setProperty('--box-top',`${100*bounds.top/bounds.height}%`);
            selection.style.transform=`rotate(${bounds.rotation}deg)`;
          }
        }
        const output=framedCanvas.current?.getContext('2d');
        if(layout&&output&&canvas.current)drawExportFrame(output,canvas.current,layout);
      }else if(now>=idleCheckAt){
        engine.current?.expireIdle(now);
        idleCheckAt=now+2500;
      }
      if(drawnTime!==at||drawn?.p.settings.fps!==s.p.settings.fps){
        if(timeLabel.current)timeLabel.current.textContent=timecode(at,s.p.settings.fps);
      }
      if(drawnTime!==at||drawn?.zoom!==s.zoom){
        if(playhead.current)playhead.current.style.left=`${at/SECOND*s.zoom}px`;
      }
      drawn=s;
      drawnTime=at;
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(frame);document.fonts.removeEventListener('loadingdone',invalidate);engine.current?.dispose();};
  },[message]);
  useEffect(()=>{if(error){const timer=setTimeout(()=>message(''),8000);return()=>clearTimeout(timer);}},[error,message]);
  useEffect(()=>{if(success){const timer=setTimeout(()=>setSuccess(''),6000);return()=>clearTimeout(timer);}},[success]);
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{if(progress!==null||subtitleOpen||!initialized||projectOperation.current)return;if(trackToDelete){if(e.key==='Escape')setTrackToDelete(undefined);return;}if(e.key==='Escape'){if(document.fullscreenElement===programViewer.current&&programViewer.current){void toggleExpandedViewer();return;}setHome(false);setExportOpen(false);setRenderReview(undefined);setWorkspaceDialog(undefined);setContentSection(undefined);setTransitionSelection(undefined);return;}if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable="true"],.source-monitor'))return;const mod=e.ctrlKey||e.metaKey;
      if(home||exportOpen||workspaceDialog||contentSection||transitionSelection)return;
      if(e.code==='Space'){if((e.target as HTMLElement).closest('button')&&!(e.target as HTMLElement).closest('.timeline-clip'))return;e.preventDefault();toggle();}else if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();stop();if(e.shiftKey)redo();else undo();}
      else if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();if(e.shiftKey)saveFile();else void saveLocal();}
      else if(mod&&e.key.toLowerCase()==='i'){e.preventDefault();void openMediaPicker();}
      else if(mod&&e.key.toLowerCase()==='c'){e.preventDefault();copySelection();}else if(mod&&e.key.toLowerCase()==='x'){e.preventDefault();copySelection(true);}else if(mod&&e.key.toLowerCase()==='v'){e.preventDefault();pasteSelection();}else if(mod&&e.key.toLowerCase()==='d'){e.preventDefault();runClip(duplicateClip);}else if(mod&&e.key.toLowerCase()==='e'){e.preventDefault();if(busy||!endTime(stateRef.current.p))return;stop();setExportName(stateRef.current.p.name);setExportOpen(true);}
      else if(mod&&e.altKey&&e.key.toLowerCase()==='s'){e.preventDefault();separateAudio();}
      else if(e.key.toLowerCase()==='s'||(mod&&e.key.toLowerCase()==='b')){e.preventDefault();split();}else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();if(e.shiftKey)runClip(rippleDelete);else remove();}
      else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();stop();const fps=stateRef.current.p.settings.fps;seek(frameToTime(timeToFrame(timeRef.current,fps)+(e.key==='ArrowLeft'?-1:1),fps));}
      else if(e.key.toLowerCase()==='k')stop();else if(e.key.toLowerCase()==='l')void play();else if(e.key.toLowerCase()==='j'){stop();seek(timeRef.current-SECOND);}
      else if(e.key==='+'||e.key==='=')setZoom(z=>stepTimelineZoom(z,1));else if(e.key==='-')setZoom(z=>stepTimelineZoom(z,-1));
    };window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
  },[toggle,play,stop,undo,redo,saveFile,split,remove,seek,home,exportOpen,progress,workspaceDialog,contentSection,transitionSelection,subtitleOpen,trackToDelete,hasClipboard,p,selected,resources,busy,initialized]);
  async function openMediaPicker(){
    try{
      const files=await storage.pickMediaFiles();
      if(files)await importFiles(files);
      else fileInput.current?.click();
    }catch(error){message(errorText(error));}
  }
  async function importFiles(files:FileList|File[],placement?:Placement,fromDrop=false){
    if(busy||projectOperation.current||!initialized||progress!==null)return;
    stop();setBusy(true);
    const gen=generation.current;
    const start=timeRef.current;
    try {
      for(const file of Array.from(files)){
        setImportStatus(`Leyendo ${file.name}…`);
        let importedUrl:string|undefined;
        try {
          if(fromDrop){
            const current=useEditor.getState().h.present;
            if(await isVideoThumbnailCopy(file.name,file,videoThumbnailSignatures(current.assets,stateRef.current.resources)))continue;
            if(gen!==generation.current)return;
          }
          const {asset,resource}=await importMedia(file);
          importedUrl=resource.url;
          if(gen!==generation.current){URL.revokeObjectURL(resource.url);return;}
          await storage.saveMedia(asset.id,file,fraction=>setImportStatus(`Guardando ${file.name} · ${Math.round(fraction*100)} %`));
          if(gen!==generation.current){URL.revokeObjectURL(resource.url);return;}
          setResources(r=>({...r,[asset.id]:resource}));
          importedUrl=undefined;
          apply(d=>edit(d,draft=>{
            draft.assets[asset.id]=asset;
            if(!placement)return;
            const track=createTrack('video',placement==='background'?'Fondo':placement==='recording'?'Captura':'Gráficos');
            const inserted=createClip(asset,start);
            if(placement==='overlay')inserted.scale=.38;
            track.clips.push(inserted);
            if(placement==='background')draft.tracks.push(track);
            else draft.tracks.unshift(track);
          }));
        }catch(e){if(importedUrl)URL.revokeObjectURL(importedUrl);message(file.name + ': ' + errorText(e));}
      }
    }finally{setImportStatus('');setBusy(false);}
  }
  async function addGraphic(kind:Graphic,color:string,secondColor:string){
    try{
      const graphic=makeGraphic(kind,color,secondColor,p.settings.width,p.settings.height);
      setContentSection(undefined);
      await importFiles([graphic],kind==='solid'||kind==='gradient'?'background':'overlay');
    }catch(e){message(errorText(e));}
  }
  function addWatermark(assetId:string,corner:number){
    apply(d=>edit(d,draft=>{
      const asset=draft.assets[assetId];
      const track=createTrack('video','Marca de agua');
      const logo=createClip(asset);
      logo.duration=endTime(d)||asset.duration;
      logo.scale=.2;
      logo.opacity=.7;
      const {width,height}=draft.settings;
      const w=asset.width??width;
      const h=asset.height??height;
      const fit=Math.min(width/w,height/h)*logo.scale;
      const x=3+w*fit/width*50;
      const y=3+h*fit/height*50;
      logo.x=corner%2===0?x:100-x;
      logo.y=corner<2?y:100-y;
      track.clips.push(logo);
      draft.tracks.unshift(track);
    }));
    setContentSection(undefined);
  }
  function addLowerThird(name:string,role:string){
    insertTitle('lowerThird',{text:name,roleText:role});
  }
  function removeLibraryAsset(assetId:string){
    apply(d=>{
      if(d.tracks.some(track=>track.clips.some(clip=>clip.assetId===assetId))){
        throw new Error('Este medio se usa en la línea de tiempo. Quitá primero sus clips.');
      }
      return edit(d,draft=>{delete draft.assets[assetId];});
    });
  }
  function addToTimeline(assetId:string){stop();apply(d=>{const asset=d.assets[assetId];const kind=asset.kind==='audio'?'audio':'video';let track=d.tracks.find(t=>t.kind===kind&&!t.locked&&t.role!=='titles');let next=d;if(!track){track=createTrack(kind,kind==='video'?'Video':'Audio');next=edit(d,x=>{x.tracks.push(track!);});}return addClip(next,assetId,track.id);});}
  async function chooseRelink(id:string){
    relinkId.current=id;
    try{
      const files=await storage.pickMediaFiles(false);
      if(!files)relinkInput.current?.click();
      else if(files[0])await relink(files[0]);
    }catch(error){message(errorText(error));}
  }

  async function showRecovery(){
    try{
      const {projects}=await storage.listProjects('recovery');
      if(!projects.length){message('Todavía no hay revisiones anteriores guardadas.');return;}
      setRecoveryOptions(projects);
    }catch(error){message(errorText(error));}
  }

  async function restoreCopy(original:Project){
    try{
      const copy={...original,id:crypto.randomUUID(),name:original.name+' (recuperado)'};
      if(!await storage.chooseProjectLocation(copy,original.id))return;
      await loadProject(copy,true,true);
      if(useEditor.getState().h.present.id!==copy.id)throw new Error('La copia se guardó, pero el proyecto actual tiene cambios sin guardar.');
      setRecoveryOptions(undefined);
    }catch(error){message(errorText(error));}
  }

  async function relink(file:File){const id=relinkId.current;if(!id)return;setBusy(true);try{const imported=await importMedia(file);const original=stateRef.current.p.assets[id];if(imported.asset.kind!==original.kind)throw new Error('El medio debe ser del mismo tipo.');if(original.kind!=='image'&&imported.asset.duration<original.duration)throw new Error('El medio es más corto que el original. Elige el archivo original.');await storage.saveMedia(id,file);setResources(r=>({...r,[id]:imported.resource}));setSuccess('Medio reubicado.');}catch(e){message(errorText(e));}finally{setBusy(false);}}
  function toggleDualView() {
    const enabled = !dualView;
    setDualView(enabled);
    if (!saveViewPreferences({dualMonitor: enabled})) {
      message('No se pudo guardar la preferencia del visor.');
    }
  }
  function insertTitle(kind:TitlePreset='opening',content?:{text:string;roleText?:string}) {
    stop();
    const id = uid();
    try {
      const next = addTitle(useEditor.getState().h.present, timeRef.current, id, kind, content);
      apply(() => next);
      select(id);
      setDockTab('inspector');
      setContentSection(undefined);
    } catch (error) {
      message(errorText(error));
    }
  }
  function openTransition(id = selected) {
    if (!id) { message('Selecciona un clip para añadir una transición.'); return; }
    stop();
    setTransitionSelection(id);
  }
  async function startExport(){
    if(!availableFormats.length)return;stop();setExportNotice('');abort.current=new AbortController();setProgress(0);
    try{
      const result=await exportVideo(p,resources,{...exportSize,frame,fps:exportFps,bitrate:exportQuality,mime:availableFormats[exportFormat].mime,native:availableFormats[exportFormat].native},abort.current.signal,setProgress,setExportNotice);
      setRenderReview({...result,name:`${exportName||p.name}.${availableFormats[exportFormat].extension}`,fps:exportFps});
    }catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))message(errorText(e));}finally{setProgress(null);}
  }
  async function saveLocal(){
    const current=useEditor.getState().h.present;
    try{
      let location=await storage.projectLocation(current.id);
      if(!location){
        location=await storage.chooseProjectLocation(current);
        if(!location)return;
      }
      setProjectPath(location);
      projectSave.schedule(current);
      await projectSave.flush();
      setSuccess(`Proyecto guardado en ${location}`);
    }catch(error){
      message(`No se pudo guardar el proyecto. ${errorText(error)}`);
    }
  }
  function canSeparateAudio(id = selected) {
    if (!id || busy || progress !== null) return false;
    const track = p.tracks.find(track => track.clips.some(clip => clip.id === id));
    const clip = track?.clips.find(clip => clip.id === id);
    return !!clip && !track?.locked && canDetachAudio(clip, p.assets[clip.assetId]) &&
      resources[clip.assetId]?.hasAudio !== false;
  }
  function separateAudio(id = selected) {
    if (!id || !canSeparateAudio(id)) return;
    stop();
    apply(project => detachAudio(project, id));
  }
  function runClip(action:(p:Project,id:string)=>Project){stop();const id=useEditor.getState().selected;if(id)apply(d=>action(d,id));}
  function copySelection(cut=false){const state=useEditor.getState();if(!state.selected)return;try{clipboard.current=copyClip(state.h.present,state.selected);setHasClipboard(true);if(cut){stop();state.apply(d=>deleteClip(d,state.selected!));state.select();}}catch(e){message(errorText(e));}}
  function pasteSelection(mode:'insert'|'overwrite'|'overlay'='insert',at=timeRef.current){if(clipboard.current){stop();const data=clipboard.current;apply(d=>pasteClip(d,data,at,mode));}}
  function showDialog(mode:DialogMode){stop();setWorkspaceDialog(mode);}
  async function showProjects(create=false){
    if(busy||projectOperation.current)return;
    stop();
    setCreateOnHome(create);
    setHome(true);
    projectOperation.current=true;
    setBusy(true);
    try {
      try { await projectSave.flush(); } catch { /* Keep the library available for a retry or backup. */ }
      await refreshRecent();
    } catch(e) { message(`No se pudo leer el almacenamiento: ${errorText(e)}`); }
    finally { projectOperation.current=false;setBusy(false); }
  }
  async function deleteLocalProject(id:string){
    if(projectOperation.current||busy)return;
    projectOperation.current=true;
    setBusy(true);
    try {
      if(id===useEditor.getState().h.present.id){
        try { await projectSave.flush(); } catch { return; }
        await storage.deleteProject(id);
        adoptProject(createProject());
        setResources({});
        timeRef.current=0;
      }else await storage.deleteProject(id);
      setRecent(projects=>projects.filter(project=>project.id!==id));
    } catch(e) { message(errorText(e)); }
    finally { projectOperation.current=false;setBusy(false); }
  }
  function updateViewerTitle(changes:Partial<NonNullable<Clip['title']>>){
    if(!clip?.title)return;
    apply(project=>{
      const current=findClip(project,clip.id)?.title;
      return current?setClipProps(project,clip.id,{title:{...current,...changes}}):project;
    });
  }
  function beginPositionDrag(event:React.PointerEvent<HTMLDivElement>){
    if(event.button!==0 || !event.isPrimary || busy || positionDrag.current)return;
    const rect=event.currentTarget.getBoundingClientRect();
    const target=(event.target as HTMLElement);
    let targetClip=clip;
    if(!targetClip?.title||!target.closest('.title-selection-box')){
      const layout=viewerLayout;
      const outputX=(event.clientX-rect.left)/rect.width;
      const outputY=(event.clientY-rect.top)/rect.height;
      const sourceX=(layout?(outputX*layout.width-layout.destination.x)/layout.destination.width:outputX)*p.settings.width;
      const sourceY=(layout?layout.sourceTop+(outputY*layout.height-layout.destination.y)/layout.destination.height*layout.sourceHeight:outputY)*p.settings.height;
      const bounds=engine.current?.titleBounds;
      if(bounds){
        for(const [id,box] of [...bounds].reverse()){
          const radians=-box.rotation*Math.PI/180;
          const dx=sourceX-box.x;
          const dy=sourceY-box.y;
          const x=dx*Math.cos(radians)-dy*Math.sin(radians);
          const y=dx*Math.sin(radians)+dy*Math.cos(radians);
          if(x>=box.left&&x<=box.left+box.width&&y>=box.top&&y<=box.top+box.height){
            targetClip=findClip(p,id);
            break;
          }
        }
      }
    }
    if(!targetClip)return;
    const clipId=targetClip.id;
    const at=timeRef.current;
    const trackIndex=p.tracks.findIndex(track=>track.clips.some(item=>item.id===clipId));
    const track=p.tracks[trackIndex];
    if(!track?.visible || track.locked || track.kind==='audio' || targetClip.audioOnly)return;
    const active=at>=targetClip.start&&at<targetClip.start+targetClip.duration;
    if(!active&&!targetClip.title)return;
    const {width,height,cinema}=p.settings;
    const layout=viewerLayout;
    const titleArea=targetClip.title?.preset?layout?.titleViewport:undefined;
    const visibleHeight=targetClip.title?.preset?cinemaHeight(width,height,layout?.renderProject.settings.cinema?.ratio??cinema?.ratio??0):height;
    const dragWidth=layout?rect.width*layout.destination.width/layout.width:rect.width;
    const dragHeight=layout?rect.height*layout.destination.height/layout.height/layout.sourceHeight:rect.height;
    if(targetClip.title&&(!active||fadeEnvelope(targetClip,at)<.25)){
      const visibleOffset=Math.min(targetClip.fadeIn??0,Math.floor(targetClip.duration/2));
      seek(targetClip.start+visibleOffset);
    }else stop();
    if(clipId!==selected)select(clipId);
    const handle=target.dataset.titleHandle;
    const box=titleSelection.current;
    const handles=box?.firstElementChild as HTMLElement|null;
    const boxWidth=handles?.offsetWidth??0;
    const boxHeight=handles?.offsetHeight??0;
    positionDrag.current={pointer:event.pointerId,base:p,clip:targetClip,trackIndex,handle,
      centerX:rect.left+(box?.offsetLeft??0),centerY:rect.top+(box?.offsetTop??0),
      boxWidth,boxHeight,startX:event.clientX,startY:event.clientY,
      width:dragWidth*(titleArea?.width??1),height:dragHeight*(titleArea?.height??visibleHeight/height)};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function updatePositionDrag(event:React.PointerEvent<HTMLDivElement>,finish=false){
    const drag=positionDrag.current;
    if(!drag || drag.pointer!==event.pointerId)return;
    const current=useEditor.getState();
    if(drag.base!==current.h.present || current.selected!==drag.clip.id){
      cancelPositionDrag(event);
      return;
    }
    const {clip,handle,centerX,centerY,startX,startY}=drag;
    const source=clip.title??clip;
    const clamp=(n:number)=>Math.min(100,Math.max(0,n));
    const dx=event.clientX-startX;
    const dy=event.clientY-startY;
    const x=clamp((source.x??50)+dx*100/drag.width);
    const y=clamp((source.y??50)+dy*100/drag.height);
    let props:Partial<Clip>=clip.title?{title:{...clip.title,x,y}}:{x,y};
    if(handle==='rotate'){
      const angle=Math.atan2(event.clientY-centerY,event.clientX-centerX);
      const startAngle=Math.atan2(startY-centerY,startX-centerX);
      const rotation=clip.rotation+(angle-startAngle)*180/Math.PI;
      props={rotation:((rotation%360+540)%360)-180};
    }else if(handle){
      const radians=clip.rotation*Math.PI/180;
      const localX=dx*Math.cos(radians)+dy*Math.sin(radians);
      const localY=-dx*Math.sin(radians)+dy*Math.cos(radians);
      const horizontal=handle.includes('e')?1:handle.includes('w')?-1:0;
      const vertical=handle.includes('s')?1:handle.includes('n')?-1:0;
      const factorX=1+2*localX*horizontal/Math.max(1,drag.boxWidth);
      const factorY=1+2*localY*vertical/Math.max(1,drag.boxHeight);
      const scaleX=clip.scaleX??1;
      const scaleY=clip.scaleY??1;
      if(horizontal&&vertical){
        const factor=(factorX*drag.boxWidth+factorY*drag.boxHeight)/(drag.boxWidth+drag.boxHeight);
        const bounded=Math.min(4/Math.max(scaleX,scaleY),Math.max(.1/Math.min(scaleX,scaleY),factor));
        props={scaleX:scaleX*bounded,scaleY:scaleY*bounded};
      }else{
        props=horizontal?{scaleX:Math.min(4,Math.max(.1,scaleX*factorX))}
          :{scaleY:Math.min(4,Math.max(.1,scaleY*factorY))};
      }
    }
    if(finish){
      cancelPositionDrag(event);
      const changed=dx!==0||dy!==0;
      if(changed)apply(d=>setClipProps(d,drag.clip.id,props));
    }else{
      const tracks=drag.base.tracks.slice();
      const track=tracks[drag.trackIndex];
      tracks[drag.trackIndex]={...track,clips:track.clips.map(c=>c.id===drag.clip.id?{...c,...props}:c)};
      positionPreview.current={base:drag.base,project:{...drag.base,tracks}};
    }
  }
  function cancelPositionDrag(event:React.PointerEvent<HTMLDivElement>){
    if(positionDrag.current?.pointer!==event.pointerId)return;
    positionDrag.current=undefined;
    positionPreview.current=undefined;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  const viewerCanvasControls={
    title:'Arrastra el texto en el visor o selecciona un clip en la línea de tiempo',
    style:{touchAction:'none',cursor:clip&&!clip.audioOnly&&p.assets[clip.assetId]?.kind!=='audio'?'move':undefined},
    onPointerDown:beginPositionDrag,
    onPointerMove:(event:React.PointerEvent<HTMLDivElement>)=>updatePositionDrag(event),
    onPointerUp:(event:React.PointerEvent<HTMLDivElement>)=>updatePositionDrag(event,true),
    onPointerCancel:cancelPositionDrag,
    onLostPointerCapture:cancelPositionDrag,
  };
  function frameStep(direction:number){stop();seek(frameToTime(timeToFrame(timeRef.current,p.settings.fps)+direction,p.settings.fps));}
  function goEdge(direction:number){const edges=[0,...p.tracks.flatMap(t=>t.clips.flatMap(c=>[c.start,c.start+c.duration]))].sort((a,b)=>a-b);const target=direction<0?edges.filter(n=>n<timeRef.current-1).at(-1):edges.find(n=>n>timeRef.current+1);if(target!==undefined){stop();seek(target);}}
  function nearest(){const clips=p.tracks.flatMap(t=>t.clips);const closest=clips.sort((a,b)=>Math.max(0,a.start-timeRef.current,timeRef.current-a.start-a.duration)-Math.max(0,b.start-timeRef.current,timeRef.current-b.start-b.duration))[0];if(closest)select(closest.id);}
  function addMarker(){apply(d=>edit(d,x=>{x.markers??=[];x.markers.push({id:uid(),time:timeRef.current,name:`Marcador ${x.markers.length+1}`});}));}
  function goMarker(direction:number){const times=(p.markers??[]).map(m=>m.time).sort((a,b)=>a-b);const at=direction<0?times.filter(t=>t<timeRef.current).at(-1):times.find(t=>t>timeRef.current);if(at!==undefined){stop();seek(at);}}
  function exportMetadata(){const rows=[['Pista','Medio','Inicio (s)','Duración (s)','Entrada del medio (s)','Volumen'],...p.tracks.flatMap(t=>t.clips.map(c=>[t.name,p.assets[c.assetId].name,c.start/SECOND,c.duration/SECOND,c.sourceIn/SECOND,c.volume]))];const csv=rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n');storage.download(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}),`${p.name}-metadatos.csv`);}
  function snapshot(){canvas.current?.toBlob(blob=>{if(blob)storage.download(blob,`${p.name}-fotograma.png`);},'image/png');}
  const selectedAsset=(sourceId?p.assets[sourceId]:undefined)??(clip?p.assets[clip.assetId]:sourceAsset);
  const menus:EditorMenu[]=[
    {label:'Archivo',items:[
      {label:'Crear proyecto…',action:()=>showProjects(true)},{label:'Abrir proyecto reciente…',action:()=>void showProjects()},{label:'Importar medios…',shortcut:'Ctrl+I',separator:true,action:()=>void openMediaPicker()},{label:'Abrir copia de recuperación…',action:()=>void showRecovery()},{label:'Importar proyecto…',action:()=>projectInput.current?.click()},{label:'Quitar medio seleccionado de la biblioteca',disabled:!sourceAsset,action:()=>sourceAsset&&removeLibraryAsset(sourceAsset.id)},
      {label:'Guardar proyecto',shortcut:'Ctrl+S',separator:true,action:()=>void saveLocal()},{label:'Descargar proyecto como .vedit',shortcut:'Ctrl+Shift+S',action:saveFile},{label:'Crear copia de seguridad',action:()=>storage.download(new Blob([serialize(p)],{type:'application/json'}),`${p.name}-respaldo-${Date.now()}.vedit`)},
      {label:'Exportar video…',shortcut:'Ctrl+E',separator:true,disabled:!duration||busy,action:()=>{stop();setExportName(p.name);setExportOpen(true);}},{label:'Exportar metadatos CSV',action:exportMetadata},{label:'Guardar fotograma PNG',action:snapshot},
      {label:'Configuración del proyecto…',separator:true,action:()=>showDialog('settings')},{label:'Usar resolución del medio seleccionado',disabled:!selectedAsset?.width||!selectedAsset?.height,action:()=>selectedAsset&&apply(d=>edit(d,x=>{x.settings.width=selectedAsset.width!;x.settings.height=selectedAsset.height!;}))},{label:'Notas del proyecto…',action:()=>showDialog('notes')},{label:'Organizador de proyectos',separator:true,action:()=>void showProjects()}]},
    {label:'Edición',items:[{label:'Deshacer',shortcut:'Ctrl+Z',disabled:!h.past.length,action:()=>{stop();undo();}},{label:'Rehacer',shortcut:'Ctrl+Shift+Z',disabled:!h.future.length,action:()=>{stop();redo();}},{label:'Historial…',action:()=>showDialog('history')},
      {label:'Cortar clip',shortcut:'Ctrl+X',separator:true,disabled:!clip,action:()=>copySelection(true)},{label:'Copiar clip',shortcut:'Ctrl+C',disabled:!clip,action:()=>copySelection()},{label:'Pegar e insertar',shortcut:'Ctrl+V',disabled:!hasClipboard,action:()=>pasteSelection()},{label:'Pegar y sobrescribir',disabled:!hasClipboard,action:()=>pasteSelection('overwrite')},{label:'Pegar en una pista nueva',disabled:!hasClipboard,action:()=>pasteSelection('overlay')},{label:'Pegar atributos',disabled:!hasClipboard||!clip,action:()=>{const c=clipboard.current?.clip;if(c&&clip)apply(d=>setClipProps(d,clip.id,{volume:c.volume,scale:c.scale,x:c.x,y:c.y,rotation:c.rotation,opacity:c.opacity,color:c.color}));}},
      {label:'Duplicar clip',shortcut:'Ctrl+D',separator:true,disabled:!clip,action:()=>runClip(duplicateClip)},{label:'Eliminar clip',shortcut:'Supr',disabled:!clip,action:remove},{label:'Eliminar y cerrar espacio en pista',shortcut:'Shift+Supr',disabled:!clip,action:()=>runClip(rippleDelete)},{label:'Eliminar espacios vacíos',action:()=>{stop();apply(closeGaps);}},{label:'Cancelar selección',separator:true,action:()=>select()},{label:'Doble visor',separator:true,checked:dualView,action:toggleDualView}]},
    {label:'Recortar',items:[{label:'Seleccionar clip más cercano',action:nearest},{label:'Abrir inspector de recortes',disabled:!clip,action:()=>setDockTab('inspector')},{label:'Recortar inicio hasta el cursor',separator:true,disabled:!clip,action:()=>runClip((d,id)=>trimAt(d,id,timeRef.current,'start'))},{label:'Recortar final hasta el cursor',disabled:!clip,action:()=>runClip((d,id)=>trimAt(d,id,timeRef.current,'end'))},{label:'Mover clip un fotograma a la izquierda',separator:true,disabled:!clip,action:()=>runClip((d,id)=>moveClip(d,id,Math.max(0,findClip(d,id)!.start-frameToTime(1,p.settings.fps))))},{label:'Mover clip un fotograma a la derecha',disabled:!clip,action:()=>runClip((d,id)=>moveClip(d,id,findClip(d,id)!.start+frameToTime(1,p.settings.fps)))},{label:'Deslizar origen un fotograma adelante',disabled:!clip,action:()=>runClip((d,id)=>{const c=findClip(d,id)!;return trimClip(d,id,c.sourceIn+frameToTime(1,p.settings.fps),c.duration);})}]},
    {label:'Línea de tiempo',items:[{label:'Insertar título',action:()=>insertTitle()},{label:'Transición de video…',disabled:!clip,action:()=>openTransition()},{label:'Dividir clip en el cursor',shortcut:'Ctrl+B',disabled:!clip,action:split},{label:'Unir con el siguiente corte',disabled:!clip,action:()=>runClip(joinNext)},{label:'Insertar espacio…',separator:true,action:()=>showDialog('gap')},{label:'Añadir pista de video',action:()=>apply(addVideoTrack)},{label:'Añadir pista de audio',action:()=>apply(addAudioTrack)},{label:'Fundido de entrada · 0.5 s',separator:true,disabled:!clip,action:()=>clip&&apply(d=>setClipProps(d,clip.id,{fadeIn:Math.min(500000,clip.duration)}))},{label:'Fundido de salida · 0.5 s',disabled:!clip,action:()=>clip&&apply(d=>setClipProps(d,clip.id,{fadeOut:Math.min(500000,clip.duration)}))},{label:'Quitar fundidos del clip',disabled:!clip,action:()=>clip&&apply(d=>setClipProps(d,clip.id,{fadeIn:0,fadeOut:0}))}]},
    {label:'Clip',items:[{label:'Separar audio',shortcut:'Ctrl+Alt+S',disabled:!canSeparateAudio(),action:()=>separateAudio()},{label:'Restablecer transformación',disabled:!clip,action:()=>clip&&apply(d=>setClipProps(d,clip.id,{scale:1,scaleX:1,scaleY:1,x:50,y:50,rotation:0,opacity:1}))},{label:'Silenciar / activar audio del clip',disabled:!clip||!!clip.audioDetached,action:()=>clip&&apply(d=>setClipProps(d,clip.id,{volume:clip.volume?0:1}))},{label:'Añadir medio seleccionado al final',disabled:!sourceAsset,action:()=>sourceAsset&&addToTimeline(sourceAsset.id)}]},
    {label:'Efectos',items:[
      {label:'Voz de Cine y mezcla de audio…',action:()=>setDockTab('audio')},
      ...(Object.keys(CONTENT_SECTIONS) as ContentSection[]).map(section=>({
        label:CONTENT_SECTIONS[section]+'…',
        action:()=>{stop();setContentSection(section);},
      })),
      {label:'Filtros y looks cinematográficos…',action:()=>showEffects()},
      {label:'Escala, posición y encuadre…',action:()=>setDockTab('transform')},
      {label:'Subtítulos automáticos…',action:()=>{stop();setSubtitleOpen(true);}},
      {label:'Insertar subtítulo',action:()=>insertTitle('subtitle')},
      {label:'Editar tipografía',disabled:!clip?.title,action:()=>setDockTab('inspector')},
      {label:'Chroma key…',action:()=>showEffects('chroma')},
    ]},
    {label:'Marcar',items:[{label:'Añadir marcador en el cursor',action:addMarker},{label:'Ir al marcador anterior',disabled:!p.markers?.length,action:()=>goMarker(-1)},{label:'Ir al marcador siguiente',disabled:!p.markers?.length,action:()=>goMarker(1)},{label:'Quitar marcador bajo el cursor',disabled:!p.markers?.length,separator:true,action:()=>apply(d=>edit(d,x=>{x.markers=x.markers?.filter(m=>Math.abs(m.time-timeRef.current)>SECOND/p.settings.fps);}))}]},
    {label:'Ver',items:[{label:'Ajustar imagen al visor',checked:viewerZoom==='fit',action:()=>setViewerZoom('fit')},{label:'Ver al 100 % · píxeles del proyecto',checked:viewerZoom===1,action:()=>setViewerZoom(1)},{label:'Ver al 50 %',checked:viewerZoom===.5,action:()=>setViewerZoom(.5)},{label:'Ampliar visor Programa',action:()=>void toggleExpandedViewer()},{label:'Biblioteca de medios',separator:true,checked:libraryVisible,action:()=>setLibraryVisible(!libraryVisible)},{label:'Mezclador de audio',action:()=>setDockTab('audio')},{label:'Histograma y color',action:()=>setDockTab('inspector')},{label:'Medidor Master',checked:metersVisible,action:()=>setMetersVisible(!metersVisible)}]},
    {label:'Reproducir',items:[{label:playing?'Pausar':'Reproducir',shortcut:'Espacio',action:toggle},{label:'Detener e ir al inicio',action:()=>{stop();seek(0);}},{label:'Fotograma anterior',shortcut:'←',separator:true,action:()=>frameStep(-1)},{label:'Fotograma siguiente',shortcut:'→',action:()=>frameStep(1)},{label:'Corte anterior',action:()=>goEdge(-1)},{label:'Corte siguiente',action:()=>goEdge(1)},{label:'Ir a un tiempo…',action:()=>showDialog('time')},{label:'Reproducir en bucle',checked:looping,separator:true,action:()=>setLooping(!looping)}]}
  ];
  const assets=importedAssets.filter(a=>(tab==='all'||a.kind===tab)&&a.name.toLowerCase().includes(query.toLowerCase()));
  return <div className={`app ${libraryVisible?'':'hide-library'} ${dualView?'':'single-view'} ${portraitViewer?'portrait-viewer':''}`} onDragStartCapture={e=>{if(e.target instanceof HTMLImageElement)e.preventDefault();}}
    onDragEndCapture={()=>{assetDragActive.current=false;}}
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}}
    onDrop={e=>{
      const internal=assetDragActive.current||e.dataTransfer.types.includes('asset');
      assetDragActive.current=false;
      if(!e.dataTransfer.files.length)return;
      e.preventDefault();
      if(!internal)void importFiles(e.dataTransfer.files,undefined,true);
    }}>
    <input type="file" ref={fileInput} hidden multiple accept="video/*,audio/*,image/*" onChange={e=>{if(e.target.files)void importFiles(e.target.files);e.target.value='';}}/>
    <input type="file" ref={projectInput} hidden accept=".vedit,application/json" onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{const next=parseProject(await file.text());if(file.name.endsWith('.recovery.vedit'))await restoreCopy(next);else await loadProject(next,true,true);}catch(e){message(errorText(e)+' Abrí Recuperar proyecto para consultar las revisiones anteriores.');}}}/>
    <input type="file" ref={relinkInput} hidden accept="video/*,audio/*,image/*" onChange={e=>{const f=e.target.files?.[0];if(f)void relink(f);e.target.value='';}}/>
    <div className="editing-shell" {...(home||exportOpen||subtitleOpen||!!trackToDelete||!!workspaceDialog||!!contentSection||!!transitionSelection?{inert:''}:{})}><MenuBar menus={menus} disabled={progress!==null||busy}/>
    <header className="app-header"><div className="brand"><div className="brand-mark"><img src={`${import.meta.env.BASE_URL}logo.png`} alt=""/></div><span>AtlasFX</span><span className="beta">DESARROLLO · F1</span></div><div className="header-divider"/><button className="header-home" title="Proyectos" aria-label="Ver proyectos" disabled={busy||progress!==null} onClick={()=>void showProjects()}><House size={17}/></button><ChevronRight size={14} className="muted"/><input className="project-title" aria-label="Nombre del proyecto" value={p.name} disabled={progress!==null} maxLength={200} onChange={e=>apply(d=>edit(d,x=>{x.name=e.target.value;}))}/><span className="save-status" title={projectPath||undefined}>{saved==='Guardado'?<Check size={13}/>:<LoaderCircle size={13}/>} {saved}</span><div className="header-right"><button type="button" className="button secondary" disabled={busy||progress!==null} onClick={()=>showDialog('settings')}>Ajustes</button><button className="button secondary" title="Guardar proyecto (Ctrl+S)" disabled={progress!==null} onClick={()=>void saveLocal()}><Save size={15}/><span>Guardar proyecto</span></button><button className="button primary" disabled={!duration||busy||progress!==null} onClick={()=>{stop();setExportName(p.name);setExportOpen(true);}}><Download size={15}/> Exportar video</button></div></header>
    <main className="workspace"><nav className="resource-nav" aria-label="Tipos de medios">{[{id:'all',label:'Medios',icon:FolderOpen},{id:'video',label:'Video',icon:Film},{id:'audio',label:'Audio',icon:Music2},{id:'image',label:'Imagen',icon:ImageIcon}].map(({id,label,icon:Icon})=><button key={id} className={tab===id?'selected':''} onClick={()=>setTab(id as typeof tab)}><Icon size={21}/><span>{label}</span></button>)}</nav>
    <aside className="media-panel"><div className="panel-heading"><span>Biblioteca de medios</span><span className="counter">{importedAssets.length}</span></div><div className="library-content"><button className="button primary import-button" disabled={busy||progress!==null} onClick={()=>void openMediaPicker()}>{busy?<LoaderCircle className="spin" size={15}/>:<Plus size={16}/>} {busy?'Importando…':'Importar medios'}</button><label className="search-box"><Search size={15}/><input placeholder="Buscar archivos…" aria-label="Buscar archivos" value={query} onChange={e=>setQuery(e.target.value)}/></label><div className="library-title"><span>ARCHIVOS DEL PROYECTO</span><span>{assets.length}</span></div>
      {importStatus&&<p className="hint import-status" role="status">{importStatus}</p>}
      {assets.length?<div className="asset-grid">{assets.map(a=><div key={a.id} className={`asset-card ${!resources[a.id]?'missing':''} ${sourceAsset?.id===a.id?'source-selected':''}`} tabIndex={0} role="group" aria-label={`Medio ${a.name}`} onClick={()=>setSourceId(a.id)} onKeyDown={e=>{if(e.key==='Enter'&&e.target===e.currentTarget)setSourceId(a.id);}} draggable={!!resources[a.id]&&progress===null} onDragStart={e=>{if(!e.defaultPrevented){e.dataTransfer.setData('asset',a.id);assetDragActive.current=true;}}} onDoubleClick={()=>resources[a.id]&&progress===null&&addToTimeline(a.id)}><div className="asset-preview"
        style={resources[a.id]?.videoPreview?{backgroundImage:`url("${resources[a.id].videoPreview}")`}:undefined}>
        {resources[a.id]?.videoPreview?null:resources[a.id]?.thumbnail?<img src={resources[a.id].thumbnail} alt="" draggable={false}/>:a.kind==='audio'?<Music2 size={25}/>:<Film size={25}/>}<span className="asset-duration">{(a.duration/SECOND).toFixed(1)} s</span>{resources[a.id]?<button className="asset-add" title="Añadir a la línea de tiempo" aria-label={`Añadir ${a.name}`} disabled={progress!==null} onClick={()=>addToTimeline(a.id)}><Plus size={15}/></button>:<button className="relink" title="Reubicar archivo" disabled={busy||progress!==null} onClick={()=>void chooseRelink(a.id)}><Link2 size={14}/> Reubicar</button>}</div><div className="asset-name" title={a.name}>{a.name}</div><span className="asset-meta" title={a.metadata?[a.metadata.videoCodec,a.metadata.audioCodec,a.metadata.hasAudio?'Con audio':'Sin audio'].filter(Boolean).join(' · '):undefined}>{!resources[a.id]?'Medio faltante':a.kind==='image'?'Imagen':a.kind==='audio'?'Audio':'Video'}{a.width?` · ${a.width} × ${a.height}`:''}{a.metadata?.averageFps?` · ${Number(a.metadata.averageFps.toFixed(2))} fps`:''}</span></div>)}</div>:<div className="library-empty"><div className="empty-icon"><Upload size={26}/></div><strong>{query?'Sin resultados':'Todo empieza con una idea'}</strong><p>{query?'Prueba otra búsqueda.':'Importa videos, imágenes o audio. También puedes arrastrarlos a esta ventana.'}</p>{!query&&<span className="file-formats">MP4 · MOV · WEBM · MP3 · PNG · JPG</span>}</div>}
    </div></aside>
    <section className="player-panel"><div className="viewer-pair"><SourceMonitor asset={sourceAsset} resource={sourceAsset?resources[sourceAsset.id]:undefined} fps={p.settings.fps} timelinePlaying={playing} disabled={progress!==null||busy||!dualView||home||exportOpen||subtitleOpen||!!workspaceDialog||!!contentSection||!!transitionSelection} onPlay={stop} onAdd={()=>sourceAsset&&addToTimeline(sourceAsset.id)}/><div className="program-viewer" ref={programViewer}><div className="monitor-heading"><span className="monitor-type">PROGRAMA</span><span className="monitor-filename">{p.name}</span><label className="program-output">Tamaño de salida
      <select value={exportFrameId} onChange={event=>changeOutputSize(event.target.value)}>
        <option value="project">Original del proyecto</option>
        {exportFrames.map(preset=><option key={preset.id} value={preset.id}>{preset.label} · {preset.width} × {preset.height}</option>)}
      </select></label>
      {frame&&<select aria-label="Ajuste del encuadre" value={frame.fit} onChange={event=>setExportFit(event.target.value as ExportFit)}>
        <option value="contain">Imagen completa</option><option value="cover">Llenar el cuadro</option>
      </select>}</div>{clip?.title&&<fieldset className="viewer-type" aria-label="Estilo del texto seleccionado" disabled={busy||p.tracks.some(t=>t.locked&&t.clips.some(c=>c.id===clip.id))}>
      <label>Fuente <select value={clip.title.font??''} onChange={e=>updateViewerTitle({font:TITLE_FONTS.find(f=>f===e.target.value)})}>
        <option value="">Predeterminada</option>{TITLE_FONTS.map(f=><option key={f} style={{fontFamily:f}}>{f}</option>)}</select></label>
      <label>Tamaño <input type="number" min="12" max="500" key={clip.id+':'+clip.title.size} defaultValue={clip.title.size}
        onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{const n=e.currentTarget.valueAsNumber;if(e.currentTarget.validity.valid&&Number.isFinite(n)&&n!==clip.title!.size)updateViewerTitle({size:n});else e.currentTarget.value=String(clip.title!.size);}}/></label>
      <label>Color <input type="color" value={clip.title.color} onChange={e=>updateViewerTitle({color:e.target.value})}/></label>
      <label title="Aparecer gradualmente al inicio del clip">
        <input type="checkbox" checked={!!clip.fadeIn} onChange={event=>{
          const fadeIn=event.target.checked?Math.min(clip.duration,SECOND/2):0;
          apply(project=>setClipProps(project,clip.id,{fadeIn}));
        }}/> Fundido de entrada
      </label>
      <span className="tiny muted">Arrastra el texto o usa los tiradores para redimensionarlo y girarlo</span>
    </fieldset>}<div className={`preview-stage ${fitViewer?'fit-view':'pixel-view'}${viewerLayout?' framed-view':''}`} ref={playerWrap}><div className="canvas-surface" style={fitViewer?undefined:displaySize}><div className="program-canvas" {...viewerCanvasControls} style={{...displaySize,...viewerCanvasControls.style}}>
      <canvas ref={canvas} hidden={!!viewerLayout} width={p.settings.width} height={p.settings.height}
        aria-label={viewerLayout?undefined:'Vista previa del proyecto'}/>
      {viewerLayout?<canvas ref={framedCanvas} width={viewerLayout.width} height={viewerLayout.height} aria-label="Vista previa del proyecto"/>
        :<CinemaGuides guide={cinemaGuide} project={p}/>}
      <div ref={titleSelection} className="title-selection" data-selected={!!clip?.title} hidden aria-hidden="true">
        <div className="title-selection-box">
          {['nw','n','ne','w','e','sw','s','se','rotate'].map(handle=>
            <span key={handle} data-title-handle={handle} title={handle==='rotate'?'Girar texto':'Redimensionar texto'}/>)}
        </div>
      </div></div></div></div><div className="player-info"><span>Proyecto: {p.settings.width} × {p.settings.height} · {p.settings.fps} fps</span><label className="viewer-zoom">Zoom del visor<select aria-label="Zoom del visor" disabled={viewerExpanded} value={activeViewerZoom} onChange={e=>setViewerZoom(e.target.value==='fit'?'fit':Number(e.target.value))}><option value="fit">Ajustar</option><option value="0.25">25 %</option><option value="0.5">50 %</option><option value="1">100 % · tamaño real</option><option value="2">200 %</option></select></label></div><div className="player-controls"><div className="time-display"><span ref={timeLabel}>00:00:00:00</span><span className="muted"> / {timecode(duration,p.settings.fps)}</span></div><div className="transport"><button title="Ir al inicio" aria-label="Ir al inicio" onClick={()=>seek(0)} disabled={progress!==null}><SkipBack size={17}/></button><button className="play-button" aria-label={playing?'Pausar':'Reproducir'} title="Reproducir / pausar (Espacio)" disabled={progress!==null} onClick={toggle}>{playing?<Pause size={19} fill="currentColor"/>:<Play size={19} fill="currentColor"/>}</button><button title="Ir al final" aria-label="Ir al final" onClick={()=>{stop();seek(duration);}} disabled={progress!==null}><SkipForward size={17}/></button></div><div className="player-right"><div className="monitor-control" title="Volumen de escucha: no modifica la exportación"><button aria-label={monitorGain?'Silenciar monitor':'Activar monitor'} onClick={()=>{if(monitorGain){previousMonitorGain.current=monitorGain;setMonitorGain(0);}else setMonitorGain(previousMonitorGain.current||1);}}>{monitorGain?<Volume2 size={16}/>:<VolumeX size={16}/>}</button><input aria-label="Volumen de escucha" type="range" min={0} max={1} step={.01} value={monitorGain} onChange={e=>setMonitorGain(Number(e.target.value))}/></div><button type="button" className="expand-program" onClick={()=>void toggleExpandedViewer()}>
      {viewerExpanded?<Minimize size={16}/>:<Maximize size={16}/>}
      {viewerExpanded?'Volver al editor':'Ampliar visor'}
    </button></div></div></div></div></section>
    {metersVisible&&<MasterMeter read={()=>engine.current?.meterLevels()??{master:[-60,-60],tracks:{}}}/>}</main>
    <WorkspaceDivider panel={lowerWorkspace} portrait={portraitViewer}/>
    <div className="lower-workspace" id="lower-workspace" ref={lowerWorkspace}><Timeline project={p} resources={resources} timeRef={timeRef} playheadRef={playhead} seek={seek} split={split} remove={remove} onTitle={()=>{stop();setContentSection('text');}} onTransition={openTransition} onSeparateAudio={separateAudio} onDeleteTrack={removeTrack} canSeparateAudio={canSeparateAudio} zoom={zoom} setZoom={setZoom} disabled={progress!==null}/><section className="bottom-dock" aria-label="Panel inferior"><nav className="dock-tabs" aria-label="Herramientas del panel inferior"><button className={dockTab==='inspector'?'active':''} aria-pressed={dockTab==='inspector'} onClick={()=>setDockTab('inspector')}>Inspector</button><button className={dockTab==='audio'?'active':''} aria-pressed={dockTab==='audio'} onClick={()=>setDockTab('audio')}>Audio</button><button className={dockTab==='effects'?'active':''} aria-pressed={dockTab==='effects'} onClick={()=>showEffects()}>Efectos</button>
    <button className={dockTab==='transform'?'active':''} aria-pressed={dockTab==='transform'} onClick={()=>setDockTab('transform')}>Transformar</button>
    </nav><div className="dock-content">{dockTab==='inspector'||dockTab==='transform'?
      <><Inspector project={p} canvas={canvas} engine={engine} disabled={progress!==null} onSeparateAudio={()=>separateAudio()}
        canSeparateAudio={canSeparateAudio()} transformOnly={dockTab==='transform'}/>
      {dockTab==='transform'&&<div className="cinema-panel"><CinemaFraming project={p} guide={cinemaGuide} setGuide={setCinemaGuide} disabled={progress!==null||busy}/></div>}</>
      :dockTab==='audio'?<AudioMixer project={p} engine={engine} disabled={progress!==null}/>
      :<div className="effects-dock">
        <div className="filter-options">
          <button type="button" aria-pressed={effectsGroup==='color'} onClick={()=>setEffectsGroup('color')}>Color y cine</button>
          <button type="button" aria-pressed={effectsGroup==='chroma'} onClick={()=>setEffectsGroup('chroma')}>Chroma key</button>
        </div>
        {effectsGroup==='color'?<>
          <CinemaPanel project={p} disabled={progress!==null||busy} onPreview={previewCinema}/>
          <div className="color-panel"><QuickColorFilters project={p} onPreview={previewClipColor} disabled={progress!==null||busy}/></div>
        </>:<ChromaControls clip={keyedClip} disabled={progress!==null||busy} onImport={()=>void openMediaPicker()}/>}
      </div>}</div></section></div>
    <footer className="app-footer"><span>AtlasFX</span><span className="app-footer-center"><Clapperboard/> Edición</span><span>{importedAssets.length} medios · {p.tracks.length} pistas · {(duration/SECOND).toFixed(1)} s</span></footer>
    </div>
    {(error||success)&&<div className={`toast ${error?'error':'success'}`} role={error?'alert':'status'}>{error?<AlertCircle size={18}/>:<Check size={18}/>}<span>{error||success}</span><button aria-label="Cerrar aviso" onClick={()=>{message('');setSuccess('');}}><X size={15}/></button></div>}
    {recoveryOptions&&<div className="modal-backdrop" style={{zIndex:1000}}><section className="modal" role="dialog" aria-modal="true" aria-label="Copias de recuperación">
      <h2>Copias de recuperación</h2><p>Elegí una revisión y guardala como un proyecto nuevo.</p>
      {recoveryOptions.map(item=><button key={item.id} className="button" onClick={()=>void restoreCopy(item)}>{item.name} · {new Date(item.updatedAt).toLocaleString()}</button>)}
      <button className="button" onClick={()=>setRecoveryOptions(undefined)}>Cancelar</button>
    </section></div>}
    {home&&<ProjectBrowser initialCreate={createOnHome} projects={recent} currentId={p.id} busy={busy||!initialized} onOpen={next=>void loadProject(next)} onCreate={createNamedProject} onRecover={()=>void showRecovery()} onImport={()=>projectInput.current?.click()} onClose={()=>setHome(false)} onDelete={deleteLocalProject}/>}
    {transitionSelection&&<TransitionDialog project={p} selected={transitionSelection} onClose={()=>setTransitionSelection(undefined)} onSeek={seek}/>}
    {workspaceDialog&&<WorkspaceDialog key={p.id+'-'+workspaceDialog} mode={workspaceDialog} project={p}
      time={timeRef.current} onSeek={seek} onClose={()=>setWorkspaceDialog(undefined)}/>}
    {deletingTrack&&<div className="modal-backdrop">
      <section className="modal workspace-dialog" role="dialog" aria-modal="true" aria-labelledby="remove-track-title">
        <h2 id="remove-track-title">¿Eliminar «{deletingTrack.name}»?</h2>
        <p>Se quitarán {deletingTrack.clips.length===1?'el clip de esta pista':`los ${deletingTrack.clips.length} clips de esta pista`} de la línea de tiempo. Podés deshacer el cambio con Ctrl+Z.</p>
        <div className="modal-actions">
          <button autoFocus type="button" className="button secondary" onClick={()=>setTrackToDelete(undefined)}>Cancelar</button>
          <button type="button" className="button primary" onClick={()=>removeTrack(deletingTrack.id,true)}>Eliminar pista</button>
        </div>
      </section>
    </div>}
    {subtitleOpen&&<SubtitleDialog project={p} selected={selected} resources={resources}
      onClose={()=>setSubtitleOpen(false)} onGenerated={summary=>{setSubtitleOpen(false);setSuccess(summary);}}/>}
    {contentSection&&<div className="modal-backdrop">
      <section className="modal workspace-dialog project-settings" role="dialog" aria-modal="true" aria-labelledby="content-section-title">
        <h2 id="content-section-title">{CONTENT_SECTIONS[contentSection]}</h2>
        {contentSection==='text'?<TextPresets insert={insertTitle}/>:<ContentTools section={contentSection}
          clip={clip&&!clip.audioOnly&&p.assets[clip.assetId].kind!=='audio'?clip:undefined}
          watermarkAssets={importedAssets.filter(asset=>asset.kind==='image'&&resources[asset.id])}
          updateClip={(props:Partial<Clip>)=>clip&&apply(d=>setClipProps(d,clip.id,props))}
          insertGraphic={(kind,color,secondColor)=>void addGraphic(kind,color,secondColor)}
          insertWatermark={addWatermark} insertLowerThird={addLowerThird} snapshot={snapshot}
          insertRecording={file=>{setContentSection(undefined);void importFiles([file],'recording');}}
          message={message}/>}
        <div className="modal-actions"><button autoFocus type="button" className="button secondary"
          onClick={()=>setContentSection(undefined)}>Cerrar</button></div>
      </section>
    </div>}
    {exportOpen&&renderReview&&<RenderPreview result={renderReview} notice={exportNotice}
      onBack={()=>setRenderReview(undefined)} onSave={()=>{
        storage.download(renderReview.blob,renderReview.name);
        setRenderReview(undefined);setExportOpen(false);setSuccess('Video guardado. Revisá tus descargas.');
      }}/>}
    {exportOpen&&!renderReview&&<div className="modal-backdrop"><section className="modal export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title"><button className="close-modal" aria-label="Cerrar exportación" disabled={progress!==null} onClick={()=>setExportOpen(false)}><X/></button><div className="modal-eyebrow"><Download size={17}/> EXPORTACIÓN DE VIDEO</div><h2 id="export-title">Dale salida a tu historia.</h2><p className="muted">{(duration/SECOND).toFixed(1)} segundos de video</p><div className="export-layout"><fieldset disabled={progress!==null}><label className="dialog-field">Nombre del archivo<input value={exportName} onChange={e=>setExportName(e.target.value)} maxLength={120}/></label><div className="dialog-grid"><label className="dialog-field">Tamaño de salida
      <select value={exportFrameId} onChange={event=>changeOutputSize(event.target.value)}>
        <option value="project">Original del proyecto</option>
        {exportFrames.map(preset=><option key={preset.id} value={preset.id}>{preset.label} · {preset.width} × {preset.height}</option>)}
      </select></label>
    {frame?<label className="dialog-field">Ajuste de imagen
      <select value={frame.fit} onChange={event=>setExportFit(event.target.value as ExportFit)}>
        <option value="contain">Imagen completa · añade barras si hace falta</option>
        <option value="cover">Llenar el cuadro · recorte centrado</option>
      </select></label>:<label className="dialog-field">Resolución<select value={exportResolution} onChange={e=>setExportResolution(Number(e.target.value))}>{resolutionOptions.map((r,i)=><option key={r.label} value={i}>{r.label}</option>)}</select></label>}
    <label className="dialog-field">Fotogramas por segundo<select value={exportFps} onChange={e=>setExportFps(Number(e.target.value))}>{[24,25,30,50,60].map(f=><option key={f}>{f}</option>)}</select></label></div><label className="dialog-field">Tipo de archivo<select value={exportFormat} onChange={e=>setExportFormat(Number(e.target.value))}>{availableFormats.map((f,i)=><option value={i} key={f.mime}>{f.name}</option>)}</select></label><label className="dialog-field">Calidad<select value={exportQuality} onChange={e=>setExportQuality(Number(e.target.value))}><option value={3000000}>Baja · 3 Mbps</option><option value={8000000}>Media · 8 Mbps</option><option value={12000000}>Alta · 12 Mbps</option><option value={20000000}>Máxima · 20 Mbps</option></select></label></fieldset>
      {progress===null&&<ExportFramingPreview project={p} resources={resources} sourceSize={exportSize}
        frame={frame} label={exportFrame?.label??'Original del proyecto'} initialTime={timeRef.current}/>}
    </div><div className="export-notice"><AlertCircle size={16}/><p>Esta versión exporta en tiempo real. Mantén esta ventana activa hasta terminar. El rendimiento del equipo puede afectar la fluidez del video. Los formatos dependen del navegador.</p></div>{exportNotice&&<p className="export-stream-notice" role="status">{exportNotice}</p>}{!availableFormats.length&&<p role="alert">Este navegador no ofrece un formato de exportación compatible. Prueba Chrome o Edge actualizados.</p>}{progress!==null&&<div className="progress-area"><div><span>Exportando video…</span><strong>{Math.round(progress*100)}%</strong></div><progress max={1} value={progress}/></div>}<div className="modal-actions">{progress!==null?<button className="button secondary" onClick={()=>abort.current?.abort()}>Cancelar exportación</button>:<button className="button secondary" onClick={()=>setExportOpen(false)}>Cancelar</button>}<button className="button primary" disabled={progress!==null||!availableFormats.length} onClick={()=>void startExport()}>{progress!==null?<LoaderCircle size={16} className="spin"/>:<Download size={16}/>} {progress!==null?'Renderizando…':'Renderizar y revisar'}</button></div></section></div>}
  </div>;
}
