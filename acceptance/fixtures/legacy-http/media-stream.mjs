/** Stream through the SDK; native authorization is checked for every chunk. */
export async function streamPresentation(owner, handle, res, playback) {
  return streamMedia(args=>owner.request('media.read',{presentation_handle:handle,...args}),res,playback);
}

export async function streamSocialMedia(owner, mediaID, res, range) {
  const read=args=>owner.request('social.read_media',{media_id:mediaID,...args});
  const metadata=await read({offset:0,limit:1});
  const mediaType=/^(image|video|audio)\/[a-z0-9.+-]+$/.test(metadata.media_type)
    ? metadata.media_type : 'application/octet-stream';
  return streamMedia(read,res,{presentation:{byte_length:metadata.total_bytes,media_type:mediaType},range});
}

async function streamMedia(read, res, playback) {
  let offset=0, total, end;
  const headers={'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'};
  if (playback) {
    total=Number(playback.presentation.byte_length);
    if (!Number.isSafeInteger(total) || total<1 || total>100*1024*1024) throw new Error('Invalid media length');
    end=total-1;
    if (playback.range !== undefined) {
      const match=/^bytes=(\d*)-(\d*)$/.exec(playback.range);
      if (match && (match[1] || match[2])) {
        if (!match[1]) offset=Math.max(0,total-Number(match[2]));
        else {offset=Number(match[1]); if (match[2]) end=Math.min(end,Number(match[2]));}
      } else offset=NaN;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(end) || offset>end || offset<0) {
        res.writeHead(416,{...headers,'Content-Range':`bytes */${total}`});res.end();return;
      }
    }
  }
  let started=false;
  while (!res.destroyed) {
    const limit=end===undefined ? 65536 : Math.min(65536,end-offset+1);
    const page=await read({offset,limit});
    if (res.destroyed) return;
    const bytes=Buffer.from(page.content_base64,'base64');
    if (page.offset!==offset || !Number.isSafeInteger(page.total_bytes) || page.total_bytes<1
        || page.total_bytes>100*1024*1024 || !bytes.length || bytes.length>limit
        || offset+bytes.length>page.total_bytes || total!==undefined && total!==page.total_bytes
        || page.complete!==(offset+bytes.length===page.total_bytes)) throw new Error('Invalid media response');
    if (!started) {
      started=true;
      total=page.total_bytes;
      const partial=playback?.range!==undefined;
      res.writeHead(partial ? 206 : 200,{...headers,
        'Content-Type':playback ? playback.presentation.media_type : 'application/octet-stream',
        'Content-Length':end===undefined ? total : end-offset+1,
        ...(playback ? {'Accept-Ranges':'bytes'} : {}),
        ...(partial ? {'Content-Range':`bytes ${offset}-${end}/${total}`} : {})});
    }
    offset+=bytes.length;
    if (!res.write(bytes)) await new Promise(resolve=>{
      const done=()=>{res.off('drain',done);res.off('close',done);resolve();};
      res.once('drain',done);res.once('close',done);
    });
    if (page.complete || end!==undefined && offset>end) {res.end();return;}
  }
}
