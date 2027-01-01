export function invoke<T=unknown>(command:string,request?:unknown,context?:{communityId?:string;options?:Record<string,unknown>},signal?:AbortSignal):Promise<T>;
export function subscribeFrames(receive:(frame:any)=>void):()=>void;
export function updateCommunityPresence(request:unknown):Promise<number|undefined>;
export function updateNotificationPresence(request:unknown):Promise<void>;
export function activateNotification(id:string):Promise<any>;
export function notificationArtwork(id:string,signal?:AbortSignal):Promise<any>;
export function communityConnection(id?:string):Promise<{client:{message:{verified(input:{channelId:string;signal:AbortSignal}):AsyncIterable<unknown>}}}>;
export function mediaUrl(handle:string,mediaType?:string):string;
export function readMedia(handle:string):AsyncIterable<{bytes:Uint8Array;total:number}>;
export function linkPreview(url:string,signal:AbortSignal):Promise<any>;
export function gifBytes(url:string,signal:AbortSignal):Promise<Uint8Array<ArrayBuffer>>;

export function refreshSession(): ReturnType<ReturnType<typeof import('./central-host.mjs').centralHost>['account']['session']>;
export function observeAccountTransition<T>(operation:()=>Promise<T>):Promise<T>;

export function notificationDestination(id:string):{channelID:string;community?:string}|undefined;

export function switchServer(url:string): Promise<void>;

export function deferInvitationsForLogin(): () => void;
type ConversationHost = ReturnType<typeof import('./central-host.mjs').centralHost>;
export function conversationPage(host:ConversationHost,identityId:string,after:string,signal?:AbortSignal):ReturnType<ConversationHost['conversation']['list']>;
export function rememberBotReplyScope(scopeId:string):void;
export function prioritizeCommand():void;
export function yieldBulkRead():Promise<void>|undefined;
