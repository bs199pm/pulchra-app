import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';

/** Local packaged resources, handled inside Electron; this opens no listener. */
export function installUiProtocol({protocol,root,hostOrigin:fixedHostOrigin,getHostOrigin=()=>fixedHostOrigin}) {
  const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json',
    '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.otf':'font/otf','.wasm':'application/wasm'};
  protocol.handle('pulchra-ui',async request=>{
    try {
      const url=new URL(request.url);
      if(url.hostname!=='app'||request.method!=='GET')return new Response(null,{status:403});
      const pathname=decodeURIComponent(url.pathname);
      if(pathname.includes('\\')||pathname.includes('\0'))return new Response(null,{status:400});
      let target=path.resolve(root,'.'+pathname);
      if(target!==root&&!target.startsWith(root+path.sep))return new Response(null,{status:403});
      if(!await stat(target).then(value=>value.isFile()).catch(()=>false)) {
        if(path.extname(pathname))return new Response(null,{status:404});
        target=path.join(root,'index.html');
      }
      const body=await readFile(target);
      const hostOrigin=getHostOrigin();
      const policy=path.relative(target,path.join(root,'call-activity','index.html'))===''?"default-src 'none'; script-src 'self' 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; media-src 'none'; connect-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
        :path.relative(target,path.join(root,'bot-embed-sandbox','worker.js'))===''?"default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; child-src 'none'"
        :`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' ${hostOrigin} data: blob: https://static.klipy.com https://static1.klipy.com https://static2.klipy.com; media-src 'self' ${hostOrigin} blob:; connect-src 'self' ${hostOrigin}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`;
      return new Response(body,{headers:{'Content-Type':types[path.extname(target)]??'application/octet-stream',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':policy}});
    }catch{return new Response(null,{status:404});}
  });
}
