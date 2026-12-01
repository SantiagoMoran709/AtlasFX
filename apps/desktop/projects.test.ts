import {afterEach,describe,expect,it,vi} from 'vitest';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createProject} from '../../packages/core/src/index';

const require=createRequire(import.meta.url);
const {installProjectFiles}=require('./projects.cjs');
const directories:string[]=[];
const event={trusted:true};

async function fixture(canceled=false){
  const directory=await mkdtemp(path.join(tmpdir(),'atlas-project-test-'));
  directories.push(directory);
  const destination=path.join(directory,'Mi proyecto.vedit');
  const handlers=new Map<string,(...args:unknown[])=>Promise<unknown>>();
  const ipc={handle:(name:string,handler:(...args:unknown[])=>Promise<unknown>)=>handlers.set(name,handler)};
  const app={getPath:()=>directory};
  const dialog={showSaveDialog:async()=>({canceled,filePath:canceled?'':destination})};
  installProjectFiles(ipc,(request:unknown)=>request===event,()=>undefined,app,dialog);
  const call=(name:string,...args:unknown[])=>handlers.get('atlasfx:project-'+name)!(event,...args);
  return {directory,destination,app,dialog,call};
}

afterEach(async()=>{
  for(const directory of directories.splice(0)){
    if(!path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep))throw new Error('Directorio de prueba inesperado.');
    await rm(directory,{recursive:true,force:true});
  }
});

describe('archivos de proyecto de escritorio',()=>{
  it('cancelar la ubicación no crea un proyecto ni un registro',async()=>{
    const {call,directory,destination}=await fixture(true);
    expect(await call('choose',JSON.stringify(createProject()))).toBeUndefined();
    await expect(readFile(destination)).rejects.toThrow();
    await expect(readFile(path.join(directory,'project-locations.json'))).rejects.toThrow();
  });

  it('guarda las ediciones en la ubicación elegida y la recuerda al reiniciar',async()=>{
    const {call,destination,app,dialog}=await fixture();
    const project=createProject('Primero');
    expect(await call('choose',JSON.stringify(project))).toBe(destination);
    await call('save',JSON.stringify({...project,name:'Editado'}));
    expect(JSON.parse(await readFile(destination,'utf8')).name).toBe('Editado');
    const handlers=new Map<string,(...args:unknown[])=>Promise<unknown>>();
    installProjectFiles({handle:(name:string,handler:(...args:unknown[])=>Promise<unknown>)=>handlers.set(name,handler)},
      (request:unknown)=>request===event,()=>undefined,app,dialog);
    expect(await handlers.get('atlasfx:project-location')!(event,project.id)).toBe(destination);
  });

  it('rechaza solicitudes ajenas al editor y proyectos inválidos',async()=>{
    const {call,app,dialog}=await fixture();
    await expect(call('choose','{}')).rejects.toThrow('Proyecto no válido');
    const handlers=new Map<string,(...args:unknown[])=>Promise<unknown>>();
    installProjectFiles({handle:(name:string,handler:(...args:unknown[])=>Promise<unknown>)=>handlers.set(name,handler)},
      ()=>false,()=>undefined,app,dialog);
    await expect(handlers.get('atlasfx:project-save')!({},JSON.stringify(createProject())))
      .rejects.toThrow('Origen de guardado no autorizado');
  });
});

it.each(['ENOSPC','EACCES'])('un error %s al reemplazar permite recuperar y reintentar',async(code)=>{
  const {call,destination}=await fixture();
  const previous=JSON.stringify(createProject('Revisión confirmada'));
  const edited=JSON.stringify({...JSON.parse(previous),name:'Revisión pendiente'});
  await call('choose',previous);
  const fs=require('node:fs/promises');
  const rename=fs.rename.bind(fs);
  const fault=vi.spyOn(fs,'rename').mockImplementation(async(...args:unknown[])=>{
    if(args[1]===destination)throw Object.assign(new Error('Sin espacio de prueba'),{code});
    return rename(...args);
  });
  try{
    await expect(call('save',edited,previous)).rejects.toThrow('Sin espacio');
    expect(await readFile(destination,'utf8')).toBe(previous);
    expect(await readFile(destination+'.recovery.vedit','utf8')).toBe(previous);
  }finally{fault.mockRestore();}
  await call('save',edited,previous);
  expect(await readFile(destination,'utf8')).toBe(edited);
  expect(await readFile(destination+'.recovery.vedit','utf8')).toBe(previous);
});

it('impide recuperar sobre el archivo del mismo proyecto',async()=>{
  const {call,destination}=await fixture();
  const original=createProject('Original');
  await call('choose',JSON.stringify(original));
  await expect(call('choose',JSON.stringify(createProject('Copia')),original.id)).rejects.toThrow('otro destino');
  expect(JSON.parse(await readFile(destination,'utf8')).id).toBe(original.id);
});
