const {app,BrowserWindow,ipcMain}=require('electron');
const {mkdtempSync,readFileSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {createServer}=require('node:http');
const fs=require('node:fs');
const profile=mkdtempSync(join(require('node:os').tmpdir(),'atlas-large-'));
app.setPath('userData',profile);
async function exercise(mp4){
 if(!window.atlasfxProjects){
  const folder=await navigator.storage.getDirectory();
  let choices=0;
  window.showSaveFilePicker=async()=>{
   if(++choices===1)throw new DOMException('Cancelado','AbortError');
   return folder.getFileHandle('Proyecto navegador.vedit',{create:true});
  };
 }
 const wait=(ms=90)=>new Promise(resolve=>setTimeout(resolve,ms));
 async function until(test,message){
  for(let i=0;i<500;i++){const result=test();if(result)return result;await wait();}
  throw Error(message+' '+(document.querySelector('[role=alert]')?.textContent??document.querySelector('.toast')?.innerText??''));
 }
 const button=(label,scope=document)=>[...scope.querySelectorAll('button')].find(item=>item.textContent.trim()===label);
 await until(()=>button('Nuevo proyecto')&&!button('Nuevo proyecto').disabled,'App did not initialize');
 button('Nuevo proyecto').click();
 await until(()=>document.querySelector('#new-project-title'),'Creation dialog missing');
 const form=document.querySelector('#new-project-title').closest('form');
 const input=form.querySelector('input');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Prueba de recuperación');
 input.dispatchEvent(new Event('input',{bubbles:true}));
 await wait();
 button('Elegir ubicación y crear',form).click();
 await wait(180);
 await until(()=>button('Elegir ubicación y crear',form)&&!button('Elegir ubicación y crear',form).disabled,'Cancel did not keep creation pending');
 if(!document.querySelector('.project-browser')||document.querySelectorAll('.project-tile').length)throw Error('Canceled creation persisted a project');
 button('Elegir ubicación y crear',form).click();
 await wait(180);
 await until(()=>!document.querySelector('.project-browser'),'Chosen project did not open');
 const bytes=Uint8Array.from(atob(mp4),char=>char.charCodeAt(0));
 const block=new Uint8Array(8*1024*1024);
 const header=new Uint8Array(8);
 new DataView(header.buffer).setUint32(0,520*1024*1024);
 header.set([102,114,101,101],4);
 const file=new File([bytes,header,block.slice(8),...Array(64).fill(block)],'video-una-hora.mp4',{type:'video/mp4'});
 const dir=await navigator.storage.getDirectory();
 const handle=await dir.getFileHandle('video-una-hora.mp4',{create:true});
 const writer=await handle.createWritable();await writer.write(file);await writer.close();
 window.showOpenFilePicker=async()=>[handle];
 const started=performance.now();
 button('Importar medios').click();
 const add=await until(()=>document.querySelector('[aria-label="Añadir video-una-hora.mp4"]'),'Large video did not import');
 await until(()=>!document.querySelector('.import-status'),'Import did not finish');
 if(Number.parseFloat(document.querySelector('.asset-duration').textContent)<4.9)throw Error('Wrong video duration');
 await wait(1000);
 add.click();
 await until(()=>document.querySelector('.timeline-clip.video'),'Video did not enter timeline');
 await wait(1000);
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('corte-studio');r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
 const projects=await new Promise((resolve,reject)=>{const r=db.transaction('projects').objectStore('projects').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
 const project=projects[0];const asset=Object.values(project.assets)[0];
 const stored=await new Promise((resolve,reject)=>{const r=db.transaction('media').objectStore('media').get(asset.id);r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
 if(stored.format!=='handle-v1')throw Error('Browser media was copied instead of linked');
 const chunks=await new Promise(resolve=>{const r=db.transaction('mediaChunks').objectStore('mediaChunks').count();r.onsuccess=()=>resolve(r.result);});if(chunks)throw Error('Browser media was copied');
 db.close();
 return {projectId:project.id,duration:asset.duration/1e6,size:file.size,format:stored.format,seconds:Math.round((performance.now()-started)/1000)};
}
async function checkReopened(){
 for(let i=0;i<500;i++){
  const card=document.querySelector('[aria-label="Medio video-una-hora.mp4"]');
  if(card?.querySelector('.asset-add'))return {count:document.querySelectorAll('.asset-card').length,duration:card.querySelector('.asset-duration').textContent};
  await new Promise(r=>setTimeout(r,80));
 }
 throw Error('Large file did not reopen from saved chunks');
}
app.whenReady().then(async()=>{
 let server;
 let address;
 {
  const root=resolve('apps/web/dist');
  server=createServer((request,response)=>{
   const file=resolve(root,'.'+decodeURIComponent(new URL(request.url,'http://localhost').pathname));
   if(file!==root&&!file.startsWith(root+require('node:path').sep)){response.writeHead(403).end();return;}
   const target=file===root?join(root,'index.html'):file;
   response.setHeader('Content-Type',target.endsWith('.js')?'application/javascript':target.endsWith('.css')?'text/css':target.endsWith('.html')?'text/html':'application/octet-stream');
   const stream=fs.createReadStream(target);stream.on('error',()=>response.writeHead(404).end());stream.pipe(response);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  address='http://127.0.0.1:'+server.address().port+'/';
 }
 const win=new BrowserWindow({show:false,width:1560,height:980,webPreferences:{
  backgroundThrottling:false,contextIsolation:true,sandbox:true,
 }});
 try{
  await win.loadURL(address);
  const mp4=readFileSync(process.argv[2]).toString('base64');
  const result=await win.webContents.executeJavaScript('('+exercise.toString()+')('+JSON.stringify(mp4)+')',true);
  const project=await win.webContents.executeJavaScript('(async()=>{const dir=await navigator.storage.getDirectory();const handle=await dir.getFileHandle("Proyecto navegador.vedit");return JSON.parse(await (await handle.getFile()).text());})()');
  if(project.id!==result.projectId||Object.keys(project.assets).length!==1||project.tracks.flatMap(t=>t.clips).length!==1)throw Error('The selected .vedit did not contain the last edit');
  win.reload();
  await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
  await win.webContents.executeJavaScript('('+checkReopened.toString()+')()');
  await win.webContents.executeJavaScript(`(async()=>{
    const dir=await navigator.storage.getDirectory();
    const old=await dir.getFileHandle('video-una-hora.mp4');
    const src=await old.getFile();
    const next=await dir.getFileHandle('reubicado.mp4',{create:true});
    const writer=await next.createWritable();
    await writer.write(src);await writer.close();
    await dir.removeEntry(old.name);
    return [src.size,src.lastModified];
  })()`);
  win.reload();await new Promise(r=>win.webContents.once('did-finish-load',r));
  await win.webContents.executeJavaScript(`(async()=>{
    const dir=await navigator.storage.getDirectory();
    const source=await dir.getFileHandle('reubicado.mp4');
    const stat=await source.getFile();
    window.showOpenFilePicker=async()=>[source];
    for(let i=0;i<200&&(!document.querySelector('.relink')||document.querySelector('.relink').disabled);i++)await new Promise(r=>setTimeout(r,50));
    document.querySelector('.relink').click();
    for(let i=0;i<200&&!document.querySelector('.asset-add');i++)await new Promise(r=>setTimeout(r,50));
    if(!document.querySelector('.asset-add'))throw Error('No se reubicó: '+document.querySelector('.toast')?.innerText+' '+document.querySelector('.relink')?.disabled);
    const after=await source.getFile();
    if(after.size!==stat.size||after.lastModified!==stat.lastModified)throw Error('Original modificado');
  })()`,true);
  win.reload();await new Promise(r=>win.webContents.once('did-finish-load',r));
  const reopened=await win.webContents.executeJavaScript('('+checkReopened.toString()+')()');
  const recovery=await win.webContents.executeJavaScript(`(async()=>{
    const sleep=()=>new Promise(r=>setTimeout(r,50));
    const dir=await navigator.storage.getDirectory();
    const original=await dir.getFileHandle('Proyecto navegador.vedit');
    const before=await (await original.getFile()).text();
    window.showSaveFilePicker=async()=>dir.getFileHandle('recuperado.vedit',{create:true});
    const button=[...document.querySelectorAll('button')].find(b=>b.textContent==='Recuperar proyecto');
    for(let i=0;i<200&&button.disabled;i++)await sleep();
    button.click();
    for(let i=0;i<200&&!document.querySelector('[aria-label="Copias de recuperación"] .button');i++)await sleep();
    const option=document.querySelector('[aria-label="Copias de recuperación"] .button');
    if(!option)throw Error('Falta copia en la biblioteca');
    option.click();
    for(let i=0;i<200&&document.querySelector('[aria-label="Copias de recuperación"]');i++)await sleep();
    const restored=JSON.parse(await (await (await dir.getFileHandle('recuperado.vedit')).getFile()).text());
    if(restored.id===JSON.parse(before).id||before!==await (await original.getFile()).text())throw Error('Se sobrescribió el original');
    return restored.name;
  })()`,true);
  console.log(JSON.stringify({result,file:'OPFS browser file',reopened,recovery}));
  app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});

