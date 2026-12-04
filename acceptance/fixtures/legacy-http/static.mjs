import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {activityFrameDocument} from '@pulchra/standard-library/activities';

const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon',
  '.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.wasm':'application/wasm'};
export async function serveFrontend(root,req,res,onError=()=>{}) {
  try {
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(pathname.includes('\\') || pathname.includes('\0')) throw new Error('Invalid path');
    let target=path.resolve(root,'.'+pathname);
    if(target!==root && !target.startsWith(root+path.sep)) throw new Error('Invalid path');
    const activity=path.join(root,'call-activity','index.html');
    const isActivity=process.platform==='win32'?target.toLowerCase()===activity.toLowerCase():target===activity;
    const info=isActivity?{isFile:()=>true}:await stat(target).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(!info?.isFile()) {
      if(path.extname(pathname)) {res.writeHead(404);res.end();return;}
      target=path.join(root,'index.html');
    }
    const body=isActivity?activityFrameDocument():await readFile(target);
    const worker=path.join(root,'bot-embed-sandbox','worker.js');
    const isWorker=process.platform==='win32'?target.toLowerCase()===worker.toLowerCase():target===worker;
    res.writeHead(200,{'Content-Type':types[path.extname(target)]??'application/octet-stream',
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':isActivity
        ? "frame-ancestors 'self'; sandbox allow-scripts allow-forms"
        : isWorker
        ? "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; child-src 'none'"
        : "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});
    res.end(body);
  } catch (error) {onError(error);res.writeHead(404);res.end();}
}
