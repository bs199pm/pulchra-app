// Test fixture only. Production UI uses the standard-library client directly.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {createServer as createSecureServer} from 'node:https';
import {createAccountEvents} from './legacy-runtime/account-events.mjs';
import {streamPresentation, streamSocialMedia} from './legacy-http/media-stream.mjs';
import {loadGif} from '../../src/core/runtime/gif-media.mjs';
import {resolveLinkPreview} from './legacy-http/link-preview.mjs';
import {createMessageNotifications} from './legacy-runtime/message-notifications.mjs';
import {createNotificationDelivery} from './legacy-runtime/notification-delivery.mjs';
import {createNotificationArtwork} from '../../src/core/runtime/notification-artwork.mjs';
import {createNotificationBadge} from './legacy-runtime/notification-badge.mjs';
import {createCommunityPresence} from './legacy-runtime/community-presence.mjs';
import {startAccountHost, HostControlError} from '@pulchra/standard-library';
import {communityOperations, controlOperations, dispatch, IntegrationMissingError} from './legacy-http/sdk-dispatch.mjs';
import {serveFrontend} from './legacy-http/static.mjs';
import {debugRequest,debugResult,debugError,createRequestTrace} from '../../desktop/debug-log.mjs';

const MAX_BODY = 15 * 1024 * 1024; // 2 MiB avatar + 8 MiB banner, base64/JSON overhead.
const json = (res, status, value) => {
  res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'});
  res.end(JSON.stringify(value));
};

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request too large.'), {code: 'oversized'});
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Only this process imports the SDK. Browser code never sees host credentials,
// native endpoints, filesystem paths, or an arbitrary SDK method dispatcher.
export function createBridge({origin = 'http://127.0.0.1:4200', dataRoot,
  listenerPort = 57921, credentialService, signal, launch = startAccountHost,
  frontendRoot, binary, desktopWindow, browser, runtime, notifications, updateRequired = () => false, log = () => {}} = {}) {
  let host, session, starting, connecting;
  const scopedConnections = new Map();
  let requestSequence=0;
  const trace=createRequestTrace(log);
  const controller = new AbortController();
  const lifetime = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const open = async () => {
    console.log("[TRACE] server.mjs - open()");
    lifetime.throwIfAborted();
    if (host && !host.signal.aborted) return host;
    starting ??= launch({consent: true}, {dataRoot, listenerPort, credentialService,
      signal: lifetime, binary, desktopWindow, log}).then(opened => {
        host = opened;
        artwork.reset();
        badge.reset();
        presence.reset();
        events.attach(opened);
        void opened.closed.then(() => {if (host === opened) {host = undefined; session = undefined;}});
        return opened;
      }).finally(() => {starting = undefined;});
    return starting;
  };
  const community = async (communityId) => {
    const owner = await open();
    if (communityId !== undefined) {
      let pending = scopedConnections.get(communityId);
      if (pending) {
        const existing = await pending;
        if (!existing.signal.aborted) return existing;
        scopedConnections.delete(communityId);
      }
      pending = owner.connectCommunity(communityId);
      scopedConnections.set(communityId, pending);
      try {
        const connected = await pending;
        connected.signal.addEventListener('abort', () => {
          if (scopedConnections.get(communityId) === pending) scopedConnections.delete(communityId);
        }, {once:true});
        return connected;
      } catch (error) {
        if (scopedConnections.get(communityId) === pending) scopedConnections.delete(communityId);
        throw error;
      }
    }
    if (session && !session.signal.aborted) return session;
    connecting ??= owner.connectCommunity().then(value => session = value).finally(() => {connecting = undefined;});
    return connecting;
  };
  const stop = async () => {
    controller.abort();
    artwork.reset();
    badge.stop();
    await presence.stop();
    messages.stop();
    await events.stop();
    await starting?.catch(error => trace('request_failed',{operation:'stop_pending_host',error:debugError(error)}));
    await host?.stop();
    session = undefined;
    trace.close();
  };
  const artwork = createNotificationArtwork({open,community,onError:(operation,error)=>trace('request_failed',{operation,error:debugError(error)})});
  const badge = createNotificationBadge({open,onError:(operation,error)=>trace('request_failed',{operation,error:debugError(error)})});
  const delivery = createNotificationDelivery({native: notifications && {
    show: value => notifications.show(value, signal => artwork.load(value,signal)),
  }, refresh: () => events.refresh(), saveMute: async (entry, scope, duration, current) => {
    if (updateRequired() || lifetime.aborted) return false;
    const owner = await open();
    const catalog = await owner.request('community.list');
    if (!catalog.some(item => item.active && item.community_id === entry.target.communityID)) return false;
    const social = (method, body = null) => owner.request('social.request', {contract:'pulchra-social/1', operation_id:randomUUID(),
      method, path:'/users/me/preferences/channel-notifications', query:{}, body});
    const response = await social('GET');
    if (response.status !== 200 || !response.body?.mutes) return false;
    const active = values => Object.fromEntries(Object.entries(values ?? {}).filter(([, until]) => until === 0 || until > Date.now()));
    const body = {mutes:active(response.body.mutes), communityMutes:active(response.body.communityMutes)};
    body[scope === 'channel' ? 'mutes' : 'communityMutes'][scope === 'channel' ? entry.target.channelID : entry.target.communityID] = duration === 0 ? 0 : Date.now() + duration;
    if (!await current() || owner.signal.aborted || lifetime.aborted) return false;
    return (await social('PUT', body)).status === 200;
  }});
  const messages = createMessageNotifications({open, community, deliver: value => delivery.deliver(value), reset: () => {artwork.reset();delivery.reset();},
    onError: (operation, error) => trace('request_failed', {operation, error: debugError(error)})});
  const presence = createCommunityPresence({open,community,onError:(operation,error)=>trace('request_failed',{operation,error:debugError(error)})});
  const events = createAccountEvents({onAccount: page => {delivery.account(page); messages.account(page); presence.account(page);badge.account(page);},
    onChanged: topics => {messages.changed(topics);presence.changed(topics);}, onError: (operation, error) => trace('request_failed', {operation, error: debugError(error)})});
  const handle = async (req, res) => {
    const allowedOrigin = req.socket.encrypted ? browser?.origin : origin ?? `http://127.0.0.1:${server.address().port}`;
    if (!allowedOrigin || req.headers.host !== new URL(allowedOrigin).host) {json(res,403,{code:'forbidden'});return;}
    if (runtime && req.url === '/api/runtime' && req.method === 'GET' && req.headers['x-pulchra-runtime'] === runtime.token) {
      json(res,200,{...runtime.state(),notificationUnread:badge.unread()});return;
    }
    if (req.url?.startsWith('/api/') && req.url !== '/api/update-state' && updateRequired()) {
      json(res, 426, {code:'update_required', message:'Update Pulchra Desktop to continue.'}); return;
    }
    if (frontendRoot && req.method === 'GET' && !req.url?.startsWith('/api/')) {
      if (req.headers.host !== new URL(allowedOrigin).host) {json(res,403,{code:'forbidden'});return;}
      try {await serveFrontend(frontendRoot,req,res,error=>trace('request_failed',{operation:'serve_frontend',error:debugError(error)}));}catch(error){trace('request_failed',{operation:'serve_frontend',error:debugError(error)});if(res.headersSent)res.destroy();else json(res,500,{code:'frontend_unavailable'});} return;
    }
    // Browser media elements cannot supply custom headers. Require same-origin
    // Fetch Metadata and the exact local Host; every chunk is authorized by SDK.
    if (req.url?.startsWith('/api/video?') && req.method === 'GET') {
      if (req.headers['sec-fetch-site'] !== 'same-origin' ||
          req.headers.origin && req.headers.origin !== allowedOrigin) {json(res,403,{code:'forbidden'});return;}
      try {
        const params=new URL(req.url,allowedOrigin).searchParams;
        const channel=params.get('channel'), attachment=params.get('attachment');
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(channel ?? '') || !/^[a-zA-Z0-9_-]{1,128}$/.test(attachment ?? '')) {
          json(res,400,{code:'invalid_media_request'});return;
        }
        // Obtain a fresh grant on every range request, including a later seek.
        const connection=await community();
        const response=await connection.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{
          kind:'media_presentation',args:{channel_id:channel,attachment_id:attachment},
        }}}}});
        const result=response.message?.args?.value;
        if (result?.kind!=='media_presentation' || !/^video\/[a-z0-9.+-]+$/.test(result.args.value.media_type)) {
          json(res,404,{code:'media_unavailable'});return;
        }
        if (res.destroyed) return;
        if (connection.signal.aborted) {res.destroy();return;}
        await streamPresentation(await open(),result.args.value.presentation_handle,res,
          {presentation:result.args.value,range:req.headers.range});
      } catch (error) {
        trace('request_failed',{operation:'stream_video',error:debugError(error)});
        if (res.headersSent) res.destroy(); else if (!res.destroyed) json(res,404,{code:'media_unavailable'});
      }
      return;
    }
    if (req.url?.startsWith('/api/gif?') && req.method === 'GET') {
      if (req.headers['sec-fetch-site'] !== 'same-origin' ||
          req.headers.origin && req.headers.origin !== allowedOrigin) {json(res,403,{code:'forbidden'});return;}
      const disconnected = new AbortController();
      res.once('close', () => disconnected.abort());
      try {
        const url = new URL(req.url, allowedOrigin).searchParams.get('url');
        const bytes = await loadGif(url, {signal:AbortSignal.any([lifetime, disconnected.signal, AbortSignal.timeout(20000)])});
        res.writeHead(200, {'Content-Type':'image/gif', 'Content-Length':bytes.length,
          'Cache-Control':'private, max-age=3600', 'X-Content-Type-Options':'nosniff',
          'Cross-Origin-Resource-Policy':'same-origin'});
        res.end(bytes);
      } catch {if (!res.destroyed) json(res,404,{code:'gif_unavailable'});}
      return;
    }
    const media = /^\/api\/social-media\/([A-Za-z0-9_-]{16,128})$/.exec(req.url ?? '');
    if (media && req.method === 'GET') {
      if (req.headers.host !== new URL(allowedOrigin).host || req.headers['sec-fetch-site'] !== 'same-origin' ||
          req.headers.origin && req.headers.origin !== allowedOrigin) {json(res,403,{code:'forbidden'}); return;}
      try {
        const owner = await open();
        await streamSocialMedia(owner,media[1],res,req.headers.range);
      } catch (error) {trace('request_failed',{operation:'read_social_media',error:debugError(error)});if (res.headersSent) res.destroy(); else json(res,404,{code:'media_unavailable'});}
      return;
    }
    // Exact Host + Origin and a non-simple header prevent remote sites from
    // borrowing this local account. Angular proxies /api without changing Host.
    if (req.headers.host !== new URL(allowedOrigin).host || req.headers.origin !== allowedOrigin ||
        req.headers['x-pulchra-ui'] !== '1' || req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/json') {
      json(res, 403, {code: 'forbidden'}); return;
    }
    if (req.url === '/api/update-state' && runtime) {json(res,200,runtime.state().updates);return;}
    let diagnostic;
    const started=performance.now();
    try {
      if (req.url === '/api/link-preview') {
        const value = await readBody(req);
        if (typeof value?.url !== 'string' || value.url.length > 2048) {json(res,400,{code:'invalid_preview_url'});return;}
        const disconnected = new AbortController(); res.once('close',()=>disconnected.abort());
        try {
          const preview = await resolveLinkPreview(value.url,AbortSignal.any([lifetime,disconnected.signal,AbortSignal.timeout(8000)]));
          json(res,200,{preview});
        } catch {if (!res.destroyed) json(res,200,{preview:null});}
        return;
      }
      if(req.url==='/api/media') {
        const value=await readBody(req);
        if (!value || Object.keys(value).length!==1 || typeof value.presentation_handle!=='string'
            || value.presentation_handle.length<1 || value.presentation_handle.length>128) {
          json(res,400,{code:'invalid_media_request'});return;
        }
        await streamPresentation(await open(),value.presentation_handle,res);return;
      }
      if(req.url==='/api/debug-error'){
        const value=await readBody(req);
        if(typeof value?.operation!=='string'||value.operation.length>96){json(res,400,{code:'invalid_diagnostic'});return;}
        trace('request_failed',{operation:value.operation,error:debugError(value.error)});
        json(res,200,{recorded:true});return;
      }
      if(req.url==='/api/events'){
        const request = await readBody(req);
        if (!request || typeof request!=='object' || Array.isArray(request) || Object.keys(request).length) {
          json(res, 400, {code:'invalid_event_request'}); return;
        }
        let queued = Promise.resolve(), pending = 0;
        const send = frame => {
          if (res.destroyed) return;
          if (++pending > 128) {res.destroy(); return;}
          queued = queued.then(async () => {
            if (res.destroyed) return;
            const value = frame.event === 'account' ? {...frame, notificationClientID: client.id,
              notificationUnread: frame.page.authenticated && badge.unread(frame.page.generation)} : frame;
            if (!res.write(JSON.stringify(value) + '\n')) await new Promise(resolve => {
              const done = () => {res.off('drain', done); res.off('close', done); resolve();};
              res.once('drain', done); res.once('close', done);
            });
          }).catch(() => res.destroy()).finally(() => pending--);
        };
        const client = delivery.connect(send);
        const disconnectPresence = presence.connect(client.id);
        const unsubscribe = events.subscribe(send);
        res.once('close', () => {unsubscribe(); client.close(); disconnectPresence();});
        res.writeHead(200, {'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        res.flushHeaders();
        await open();
        return;
      }
      const request = await readBody(req);
      if (req.url === '/api/verified-posts') {
        if (!request || Object.keys(request).some(key => !['communityId','channelId'].includes(key))
            || typeof request.communityId !== 'string' || request.communityId.length < 1 || request.communityId.length > 128
            || !/^[a-f0-9]{64}$/.test(request.channelId)) {
          json(res,400,{code:'invalid_message_subscription'}); return;
        }
        const disconnected = new AbortController();
        res.once('close', () => disconnected.abort());
        const current = await community(request.communityId);
        const signal = AbortSignal.any([lifetime, disconnected.signal, current.signal]);
        res.writeHead(200, {'Content-Type':'application/x-ndjson','Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff'});
        res.flushHeaders();
        try {
          for await (const post of current.client.message.verified({channelId:request.channelId, signal})) {
            if (signal.aborted) break;
            // This stream is optional presentation. Never queue plaintext
            // behind a slow UI; durable queries provide recovery.
            if (!res.write(JSON.stringify(post)+'\n')) {res.destroy(); break;}
          }
        } finally {disconnected.abort(); res.end();}
        return;
      }
      if (req.url === '/api/community-presence') {json(res,presence.update(request)?200:409,{});return;}
      if (req.url === '/api/notification-mute') {json(res, await delivery.mute(request) ? 200 : 409, {});return;}
      if (req.url === '/api/notification-presence') {json(res, delivery.presence(request) ? 200 : 409, {}); return;}
      if (req.url === '/api/notification-artwork') {
        if (typeof request?.id !== 'string' || request.id.length > 100) {json(res,400,{});return;}
        const entry = await delivery.read(request.id);
        if (!entry) {json(res,404,{});return;}
        const disconnected=new AbortController();res.once('close',()=>disconnected.abort());
        const signal = AbortSignal.any([lifetime,disconnected.signal,AbortSignal.timeout(15000)]);
        const images = {};
        const load = async () => {
          for await (const image of artwork.load(entry,signal)) {
            Object.assign(images, image);
          }
        };
        await Promise.race([load().catch(() => undefined), new Promise(resolve => {
          if (signal.aborted) resolve(undefined); else signal.addEventListener('abort', () => resolve(undefined), {once: true});
        })]);
        if (await delivery.read(request.id) !== entry) {json(res,404,{});return;}
        json(res,200,images);return;
      }
      if (req.url === '/api/notification-activation') {
        if (typeof request?.id !== 'string' || request.id.length > 100) {json(res,400,{});return;}
        let target = await delivery.activate(request.id);
        if (target && !target.direct) {
          const catalog = await (await open()).request('community.list');
          if (!catalog.some(item => item.active && item.community_id === target.communityID)) target = null;
        }
        json(res,200,{target}); return;
      }
      if (req.url === '/api/invoke') {
        console.log("[TRACE] server.mjs - /api/invoke");
        diagnostic={id:++requestSequence,...debugRequest(request.command,request.request)};
        trace('request',diagnostic);
        if (!controlOperations.has(request.command) && !communityOperations.has(request.command)) {
          throw new IntegrationMissingError(request.command);
        }
        let value;
        if (controlOperations.has(request.command)) {
          const owner = await open();
          value = request.command === 'account.events' ? await events.refresh() : await owner.request(request.command, request.request);
        } else {
          const current = await community(request.context?.communityId);
          try { value = await dispatch(current, request.command, request.request, request.context); }
          catch (error) {
            // Admission can replace the native runtime after review returns.
            // Reconnect on the next call; never replay a possibly committed mutation.
            if (error.status === 401) current.stop();
            throw error;
          }
        }
        const result=debugResult(value);
        trace(result.kind==='error'?'request_failed':'result',{...diagnostic,status:200,duration_ms:Math.round(performance.now()-started),...result,
          ...(result.kind==='error'?{error:debugError(value?.value??value?.message?.args?.value??value?.message?.value??value)}:{})});
        json(res, 200, {value});
      } else {json(res, 404, {code: 'not_found'});}
    } catch (error) {
      trace('request_failed',{...diagnostic,error:debugError(error),duration_ms:Math.round(performance.now()-started),
        status:Number.isInteger(error.status)?error.status:undefined,uncertain:error.uncertain===true,
        ...debugResult(error instanceof HostControlError ? error.error : error)});
      if (res.headersSent) {res.destroy();return;}
      if (error instanceof HostControlError) {
        if (error.error?.code === 'oversized' && error.error?.field_path === 'storage') {
          json(res, 507, {code:'storage_full',status:507,uncertain:false});
        } else json(res, 422, {code: 'host_control_error', error: error.error});
      } else if (error instanceof IntegrationMissingError) {
        json(res, 501, {code: error.code, command: error.command});
      } else {
        // Do not reflect native diagnostics or secret-bearing requests.
        const code = error.status === 507 ? 'storage_full' : ['community_mismatch', 'session_required', 'oversized'].includes(error.code)
          ? error.code : 'host_request_failed';
        json(res, code === 'storage_full' ? 507 : code === 'oversized' ? 413 : code === 'session_required' ? 401 : 502,
          {code, status: error.status ?? null, uncertain: error.uncertain === true});
      }
    }
  };
  const server = createServer(handle);
  const browserServer = browser ? createSecureServer(browser.tls, handle) : undefined;
  server.requestTimeout = 30_000;
  if (browserServer) browserServer.requestTimeout = 30_000;
  return {server, browserServer, open, stop, muteNotification: request => delivery.mute(request)};
}
