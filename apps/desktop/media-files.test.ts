import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {afterEach,describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm,writeFile,rename,readdir,open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {installMediaFiles}=require('./media-files.cjs');
const directories:string[]=[];
const event={trusted:true};
const id='f87a76cf-275f-402d-8d81-8b7abcc331c0';
async function fixture(){
  const directory=await mkdtemp(path.join(tmpdir(),'atlas-media-test-'));
  directories.push(directory);
  const source=path.join(directory,'original.mp4');
  await writeFile(source,'0123456789');
  const handlers=new Map<string,(...args:unknown[])=>Promise<unknown>>();
  const ipc={handle:(name:string,handler:(...args:unknown[])=>Promise<unknown>)=>handlers.set(name,handler)};
  const app={getPath:()=>directory};
  installMediaFiles(ipc,(request:unknown)=>request===event,app);
  const call=(name:string,...args:unknown[])=>handlers.get('atlasfx:media-'+name)!(event,...args);
  return {directory,source,call,ipc,app,handlers};
}
afterEach(async()=>{
  for(const directory of directories.splice(0)){
    if(!path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep))throw new Error('Directorio inesperado.');
    await rm(directory,{recursive:true,force:true});
  }
});
describe('medios vinculados de escritorio',()=>{
  it('recuerda el original sin copiarlo y lee solamente el rango pedido',async()=>{
    const {directory,source,call,ipc,app}=await fixture();
    await call('link',id,source);
    expect(JSON.parse(await readFile(path.join(directory,'media-locations.json'),'utf8'))[id]).toBe(source);
    expect((await readdir(directory)).sort()).toEqual(['media-locations.json','original.mp4']);
    installMediaFiles(ipc,(request:unknown)=>request===event,app);
    expect(await call('source',id)).toMatchObject({size:10,name:'original.mp4'});
    expect(Buffer.from(await call('read',id,3,7) as Uint8Array).toString()).toBe('3456');
  });
  it('permite reubicar un medio que fue movido sin duplicarlo',async()=>{
    const {source,call,directory}=await fixture();
    await call('link',id,source);
    const moved=path.join(directory,'movido.mp4');await rename(source,moved);
    await expect(call('source',id)).rejects.toThrow();
    await call('link',id,moved);
    expect(await call('source',id)).toMatchObject({name:'movido.mp4',size:10});
  });
  it('rechaza rutas relativas, rangos excesivos y solicitudes ajenas al editor',async()=>{
    const {source,call,handlers}=await fixture();
    await expect(call('link',id,'relative.mp4')).rejects.toThrow('Medio no válido');
    await call('link',id,source);
    await expect(call('read',id,0,33*1024*1024)).rejects.toThrow('Lectura de medio no válida');
    await expect(call('read',id,-1,5)).rejects.toThrow('Lectura de medio no válida');
    await expect(handlers.get('atlasfx:media-source')!({},id)).rejects.toThrow('Solicitud no autorizada');
  });
});

it('reubica 513 MiB sin alterar el SHA-256 del original',async()=>{
  const {source,directory,call}=await fixture();
  const file=await open(source,'r+');
  try{await file.truncate(513*1024*1024);}finally{await file.close();}
  async function digest(filename:string){
    const hash=createHash('sha256');
    for await(const bytes of createReadStream(filename))hash.update(bytes);
    return hash.digest('hex');
  }
  const original=await digest(source);
  await call('link',id,source);
  const moved=path.join(directory,'video grande.mp4');
  await rename(source,moved);
  await expect(call('source',id)).rejects.toThrow();
  await call('link',id,moved);
  expect(await call('source',id)).toMatchObject({size:513*1024*1024});
  expect(await digest(moved)).toBe(original);
});
