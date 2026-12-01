const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
function installMediaFiles(ipc, isEditor, app) {
  const registry=path.join(app.getPath('userData'),'media-locations.json');
  let entries;
  let queue=Promise.resolve();
  async function locations(){
    if(!entries){
      try{entries=JSON.parse(await fs.readFile(registry,'utf8'));}
      catch(error){if(error.code!=='ENOENT')throw error;entries={};}
    }
    return entries;
  }
  ipc.handle('atlasfx:media-link',async(event,id,filename)=>{
    if(!isEditor(event))throw new Error('Solicitud no autorizada.');
    if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||typeof filename!=='string'||!path.isAbsolute(filename))throw new Error('Medio no válido.');
    const stat=await fs.stat(filename);
    if(!stat.isFile())throw new Error('El medio no es un archivo.');
    const work=queue.then(async()=>{
      const next={...await locations(),[id]:filename};
      const temporary=registry+'.tmp';
      await fs.writeFile(temporary,JSON.stringify(next),'utf8');
      await fs.rename(temporary,registry);
      entries=next;
    });
    queue=work.catch(()=>{});
    await work;
  });
  ipc.handle('atlasfx:media-source',async(event,id)=>{
    if(!isEditor(event))throw new Error('Solicitud no autorizada.');
    const filename=(await locations())[id];
    if(typeof filename!=='string')throw new Error('Reubicá el archivo original.');
    const stat=await fs.stat(filename);
    return {url:pathToFileURL(filename).href,size:stat.size,name:path.basename(filename)};
  });
  ipc.handle('atlasfx:media-read',async(event,id,start,end)=>{
    if(!isEditor(event))throw new Error('Solicitud no autorizada.');
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end-start>32*1024*1024)throw new Error('Lectura de medio no válida.');
    const filename=(await locations())[id];
    if(typeof filename!=='string')throw new Error('Reubicá el archivo original.');
    const file=await fs.open(filename,'r');
    try{
      const bytes=Buffer.alloc(end-start);
      const {bytesRead}=await file.read(bytes,0,bytes.length,start);
      return new Uint8Array(bytes.buffer,bytes.byteOffset,bytesRead);
    }finally{await file.close();}
  });
}
module.exports={installMediaFiles};
