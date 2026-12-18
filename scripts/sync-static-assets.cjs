const fs=require('node:fs'),path=require('node:path');
const root=process.argv[2]||path.resolve(__dirname,'..'),workerPath=path.join(root,'worker.js'),publicDir=path.join(root,'public');
const source=fs.readFileSync(workerPath,'utf8'),marker='const STATIC_FILES = ',markerIndex=source.indexOf(marker);
const jsonStart=markerIndex+marker.length,jsonEnd=source.indexOf(';' + String.fromCharCode(10),jsonStart);
if(markerIndex<0||jsonEnd-jsonStart<100000)throw new Error('Unsafe STATIC_FILES boundary '+markerIndex+'/'+jsonEnd);
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8'};
const binary=new Set(['.png','.jpg','.jpeg','.webp','.gif','.ico','.woff','.woff2','.ttf','.otf','.mp3','.mp4','.pdf']);
const next={};
for(const entry of fs.readdirSync(publicDir,{withFileTypes:true})){
 if(!entry.isFile())continue;
 const name=entry.name,bytes=fs.readFileSync(path.join(publicDir,name)),ext=path.extname(name).toLowerCase(),isBinary=binary.has(ext);
 next['/'+name]={contentType:mime[ext]||'application/octet-stream',...(isBinary?{encoding:'base64'}:{}),body:isBinary?bytes.toString('base64'):bytes.toString('utf8')};
}
const json=JSON.stringify(next).replace(/\\u2028/g,'\\\\u2028').replace(/\\u2029/g,'\\\\u2029');
JSON.parse(json);
fs.writeFileSync(workerPath,source.slice(0,jsonStart)+json+source.slice(jsonEnd),'utf8');
console.log('Embedded '+Object.keys(next).length+' public assets; boundary '+jsonEnd+'.');
