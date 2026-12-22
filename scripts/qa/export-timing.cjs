const { spawnSync } = require('node:child_process');

// Inspect packet timestamps independently of the decoded flash and tone detector.
function packetTiming(ffmpeg, file) {
  const run = spawnSync(ffmpeg, ['-loglevel','error','-copyts','-i',file,
    '-map','0:v:0','-map','0:a:0','-c','copy','-f','framecrc','-'],
    {encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
  if (run.status !== 0) throw Error('No se pudieron inspeccionar los tiempos del archivo.');
  const tracks = [[],[]], bases=[];
  for (const line of run.stdout.split(/\r?\n/)) {
    const base = /^#tb (\d+): (\d+)\/(\d+)/.exec(line);
    if (base) bases[Number(base[1])] = Number(base[2])/Number(base[3]);
    const packet = /^(\d+),\s*-?\d+,\s*(-?\d+),\s*(\d+)/.exec(line);
    if (packet) tracks[Number(packet[1])].push([Number(packet[2]), Number(packet[3])]);
  }
  const [video,audio] = tracks.map((packets,index)=>{
    if (!packets.length || !bases[index]) throw Error('Pista sin marcas de tiempo.');
    let first=Infinity, end=-Infinity;
    for (const [pts,duration] of packets){
      first=Math.min(first,pts);
      end=Math.max(end,pts+duration);
    }
    return {firstPTS:first*bases[index],lastEndPTS:end*bases[index],span:(end-first)*bases[index]};
  });
  return {video,audio};
}
module.exports={packetTiming};
