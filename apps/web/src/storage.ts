import type {ImportFile} from './media';
import {parseProject, serialize, type Project} from '@corte/core';
let db: Promise<IDBDatabase> | undefined;
function database() {
  return db ??= new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open('corte-studio',3);
    request.onupgradeneeded = () => {
      const stores=request.result.objectStoreNames;
      if(!stores.contains('projects'))request.result.createObjectStore('projects',{keyPath:'id'});
      if(!stores.contains('media'))request.result.createObjectStore('media');
      if(!stores.contains('mediaChunks'))request.result.createObjectStore('mediaChunks');
      if(!stores.contains('recovery'))request.result.createObjectStore('recovery',{keyPath:'id'});
      if(!stores.contains('projectFiles'))request.result.createObjectStore('projectFiles');
    };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
}
async function put(store: string,value: unknown,key?: string) {
  const d = await database();
  return new Promise<void>((resolve,reject) => { const tx=d.transaction(store,'readwrite');tx.objectStore(store).put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error); });
}
async function get<T>(store: string,key: string): Promise<T|undefined> {
  const d=await database();return new Promise((resolve,reject)=>{const req=d.transaction(store).objectStore(store).get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
}
const mediaChunkSize=8*1024*1024;
interface NativeMedia {format:'native-v1';type:string}
interface LinkedMedia {format:'handle-v1';handle:ReadableMediaFile}
interface ReadableMediaFile {name:string;getFile():Promise<File>}
const chosenMedia=new WeakMap<File,ReadableMediaFile>();
export async function pickMediaFiles(multiple=true):Promise<File[]|undefined>{
  if(!window.showOpenFilePicker||window.atlasfxMedia)return;
  try{
    const handles=await window.showOpenFilePicker({multiple});
    return await Promise.all(handles.map(async handle=>{
      const file=await handle.getFile();chosenMedia.set(file,handle);return file;
    }));
  }catch(error){
    if(error instanceof DOMException&&error.name==='AbortError')return [];
    throw error;
  }
}
interface MediaParts {
  format:'chunks-v1';
  group:string;
  parts:number;
  size:number;
  type:string;
}

async function removeMediaParts(record:Blob|MediaParts|NativeMedia|LinkedMedia|undefined){
  if(!record||record instanceof Blob||record.format!=='chunks-v1')return;
  const db=await database();
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('mediaChunks','readwrite');
    for(let index=0;index<record.parts;index++)tx.objectStore('mediaChunks').delete(`${record.group}/${index}`);
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}

export async function saveMedia(id:string,file:Blob,onProgress?:(fraction:number)=>void){
  const previous=await get<Blob|MediaParts|NativeMedia|LinkedMedia>('media',id);
  const handle=chosenMedia.get(file as File);
  if(window.atlasfxMedia&&file instanceof File&&window.atlasfxMedia.path(file)){
    await window.atlasfxMedia.link(id,file);
    await put('media',{format:'native-v1',type:file.type} satisfies NativeMedia,id);
    await removeMediaParts(previous).catch(()=>{});
    onProgress?.(1);return;
  }
  if(handle){
    await put('media',{format:'handle-v1',handle} satisfies LinkedMedia,id);
    await removeMediaParts(previous).catch(()=>{});
    onProgress?.(1);return;
  }
  if(file.size>512*1024*1024)throw new Error('Para archivos de más de 512 MB, usá Importar medios en un navegador compatible o abrí AtlasFX.exe. Así se vincula el original sin copiarlo.');
  if(file.size<=mediaChunkSize){
    await put('media',file,id);
    onProgress?.(1);
  }else{
    const record:MediaParts={
      format:'chunks-v1',group:crypto.randomUUID(),parts:Math.ceil(file.size/mediaChunkSize),
      size:file.size,type:file.type,
    };
    try{
      for(let index=0;index<record.parts;index++){
        await put('mediaChunks',file.slice(index*mediaChunkSize,(index+1)*mediaChunkSize),`${record.group}/${index}`);
        onProgress?.((index+1)/record.parts);
      }
      // Publish only when every part is durable. A failed import leaves no partial media record.
      await put('media',record,id);
    }catch(error){
      await removeMediaParts(record).catch(()=>{});
      if(error instanceof DOMException&&error.name==='QuotaExceededError'){
        throw new Error('No hay suficiente espacio disponible para guardar este medio en la biblioteca.');
      }
      throw error;
    }
  }
  await removeMediaParts(previous).catch(()=>{});
}

export async function loadMedia(id:string):Promise<Blob|ImportFile|undefined>{
  const record=await get<Blob|MediaParts|NativeMedia|LinkedMedia>('media',id);
  if(!record||record instanceof Blob)return record;
  if(record.format==='handle-v1')return record.handle.getFile();
  if(record.format==='native-v1'){
    const bridge=window.atlasfxMedia;
    if(!bridge)throw new Error('Este medio está vinculado a AtlasFX de escritorio. Reubicá el original.');
    const source=await bridge.source(id);
    const read=async(start:number,end:number)=>{
      const bytes=await bridge.read(id,start,end);
      return new Uint8Array(bytes).buffer;
    };
    return {
      ...source,type:record.type,sourceUrl:source.url,
      slice:(start=0,end=source.size)=>({arrayBuffer:()=>read(start,Math.min(end,source.size))}),
      arrayBuffer:async()=>{
        if(source.size>192*1024*1024)throw new Error('Este medio debe procesarse por streaming; es demasiado grande para decodificarlo completo en memoria.');
        const result=new Uint8Array(source.size);
        for(let start=0;start<source.size;start+=mediaChunkSize){
          result.set(new Uint8Array(await read(start,Math.min(start+mediaChunkSize,source.size))),start);
        }
        return result.buffer;
      },
    };
  }
  const parts:Blob[]=[];
  for(let index=0;index<record.parts;index++){
    const part=await get<Blob>('mediaChunks',`${record.group}/${index}`);
    if(!part)throw new Error('Falta una parte del archivo de medios. Reubicá el original.');
    parts.push(part);
  }
  const blob=new Blob(parts,{type:record.type});
  if(blob.size!==record.size)throw new Error('El archivo de medios está incompleto.');
  return blob;
}

interface WritableProjectFile {
  isSameEntry(other:WritableProjectFile):Promise<boolean>;
  name:string;
  createWritable():Promise<{write(data:string):Promise<void>;close():Promise<void>}>;
}
declare global {
  interface Window {
    showOpenFilePicker?:(options:unknown)=>Promise<ReadableMediaFile[]>;
    atlasfxMedia?:{
      path(file:File):string;
      link(id:string,file:File):Promise<void>;
      source(id:string):Promise<{url:string;size:number;name:string}>;
      read(id:string,start:number,end:number):Promise<Uint8Array>;
    };
    atlasfxProjects?:{
      choose(json:string,protectId?:string):Promise<string|undefined>;
      location(id:string):Promise<string|undefined>;
      save(json:string,previous?:string):Promise<void>;
    };
    showSaveFilePicker?:(options:unknown)=>Promise<WritableProjectFile>;
  }
}

export async function chooseProjectLocation(project:Project,protectId?:string):Promise<string|undefined>{
  const json=serialize(project);
  if(window.atlasfxProjects)return window.atlasfxProjects.choose(json,protectId);
  if(!window.showSaveFilePicker)throw new Error('Abrí AtlasFX.exe para elegir dónde guardar el proyecto.');
  try{
    const handle=await window.showSaveFilePicker({
      suggestedName:`${project.name}.vedit`,
      types:[{description:'Proyecto AtlasFX',accept:{'application/json':['.vedit']}}],
    });
    if(protectId){
      const original=await get<WritableProjectFile>('projectFiles',protectId);
      if(original && await handle.isSameEntry(original))throw new Error('Elegí otro destino para conservar el proyecto original.');
    }
    await writeProjectFile(handle,json);
    await put('projectFiles',handle,project.id);
    return handle.name;
  }catch(error){
    if(error instanceof DOMException&&error.name==='AbortError')return;
    throw error;
  }
}

async function writeProjectFile(handle:WritableProjectFile,json:string){
  const writable=await handle.createWritable();
  await writable.write(json);
  await writable.close();
}

export async function projectLocation(id:string){
  if(window.atlasfxProjects)return window.atlasfxProjects.location(id);
  return (await get<WritableProjectFile>('projectFiles',id))?.name;
}

export async function saveProject(project:Project){
  const json=serialize(project);
  const stored=await get<Project>('projects',project.id);
  let previous:string|undefined;
  if(stored){
    try{previous=serialize(parseProject(JSON.stringify(stored)));}catch{/* Keep any existing valid checkpoint. */}
  }
  if(previous && previous!==json)await put('recovery',JSON.parse(previous));
  if(window.atlasfxProjects){
    await window.atlasfxProjects.save(json,previous);
  }else{
    const handle=await get<WritableProjectFile>('projectFiles',project.id);
    if(handle)await writeProjectFile(handle,json);
  }
  await put('projects',project);
}

export function readProjectRecords(records: unknown[]) {
  const projects: Project[] = [];
  let skipped = 0;
  for (const record of records) {
    try {
      const project = parseProject(JSON.stringify(record));
      if (typeof project.updatedAt !== 'string') throw new Error('Fecha de proyecto no válida.');
      projects.push(project);
    }
    catch { skipped++; }
  }
  projects.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  return {projects, skipped};
}
export async function listProjects(store:'projects'|'recovery'='projects') {
  const d = await database();
  return new Promise<ReturnType<typeof readProjectRecords>>((resolve,reject)=>{
    const req = d.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => {
      try { resolve(readProjectRecords(req.result)); }
      catch (error) { reject(error); }
    };
    req.onerror = () => reject(req.error);
  });
}
export async function deleteProject(id: string) {
  const d=await database();return new Promise<void>((resolve,reject)=>{const tx=d.transaction('projects','readwrite');tx.objectStore('projects').delete(id);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});
}
export function download(blob: Blob,name: string) {const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),30_000);}
