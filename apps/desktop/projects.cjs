const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

async function writeAtomic(file,text){
  const temporary=path.join(path.dirname(file),`.${path.basename(file)}.${randomUUID()}.tmp`);
  try{
    const handle=await fs.open(temporary,'wx');
    try{
      await handle.writeFile(text,'utf8');
      await handle.sync();
    }finally{await handle.close();}
    await fs.rename(temporary,file);
  }catch(error){
    await fs.rm(temporary,{force:true}).catch(()=>{});
    throw error;
  }
}

function installProjectFiles(ipc,isEditor,getWindow,app,dialog){
  const registryFile=path.join(app.getPath('userData'),'project-locations.json');
  let locations;
  let queue=Promise.resolve();
  let choosing=false;
  async function loadLocations(){
    if(locations)return;
    try{
      const parsed=JSON.parse(await fs.readFile(registryFile,'utf8'));
      locations=Object.fromEntries(Object.entries(parsed).filter(([id,file])=>
        /^[\da-f-]{36}$/i.test(id)&&typeof file==='string'&&path.isAbsolute(file)));
    }catch(error){
      if(error.code!=='ENOENT')throw new Error('No se pudo leer la lista de ubicaciones de proyectos.');
      locations={};
    }
  }
  function parse(json){
    if(typeof json!=='string'||Buffer.byteLength(json,'utf8')>32*1024*1024)throw new Error('Archivo de proyecto demasiado grande.');
    const project=JSON.parse(json);
    if(project?.version!==1||typeof project.id!=='string'||! /^[\da-f-]{36}$/i.test(project.id)||
        typeof project.name!=='string'||!project.settings||!Array.isArray(project.tracks)||!project.assets){
      throw new Error('Proyecto no válido.');
    }
    return project;
  }
  function authorize(event){
    if(!isEditor(event))throw new Error('Origen de guardado no autorizado.');
  }
  function serialize(operation){
    const result=queue.then(operation);
    queue=result.catch(()=>{});
    return result;
  }
  ipc.handle('atlasfx:project-location',async(event,id)=>{
    authorize(event);
    if(typeof id!=='string'||! /^[\da-f-]{36}$/i.test(id))throw new Error('Identificador de proyecto no válido.');
    await queue;
    await loadLocations();
    return locations[id];
  });
  ipc.handle('atlasfx:project-choose',async(event,json,protectId)=>{
    authorize(event);
    if(choosing)throw new Error('Ya hay un selector de ubicación abierto.');
    const project=parse(json);
    choosing=true;
    try{
      await queue;
      await loadLocations();
      const name=project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim()||'Proyecto';
      const result=await dialog.showSaveDialog(getWindow(),{
        title:'Elegir dónde guardar el proyecto de AtlasFX',
        defaultPath:locations[project.id]??path.join(app.getPath('documents'),name+'.vedit'),
        buttonLabel:'Guardar proyecto',
        filters:[{name:'Proyecto AtlasFX',extensions:['vedit']}],
      });
      if(result.canceled||!result.filePath)return;
      const destination=result.filePath;
      if(protectId && locations[protectId] && path.relative(locations[protectId],destination)===''){
        throw new Error('Elegí otro destino para conservar el proyecto original.');
      }
      await serialize(async()=>{
        await writeAtomic(destination,json);
        const updated={...locations,[project.id]:destination};
        await writeAtomic(registryFile,JSON.stringify(updated));
        locations=updated;
      });
      return destination;
    }finally{choosing=false;}
  });
  ipc.handle('atlasfx:project-save',async(event,json,previous)=>{
    authorize(event);
    const project=parse(json);
    await serialize(async()=>{
      await loadLocations();
      const destination=locations[project.id];
      // Older projects can remain in the internal library until the user chooses a location.
      if(!destination)return;
      // Only checkpoint a validated previous revision belonging to this project.
      if(previous && previous!==json && parse(previous).id===project.id){
        await writeAtomic(destination+'.recovery.vedit',previous);
      }
      await writeAtomic(destination,json);
    });
  });
}

module.exports={installProjectFiles};
