type DailyHistory = Record<string, 'Operational' | 'Connection issues' | 'Unreachable'>;
export type ServerHistory = Record<string, {overall:DailyHistory;routes:Record<string,DailyHistory>}>;
export interface ServerCheck {status:string; latencyMs?:number; mirror?:number; serverVersion?:string;}
export interface ServerEntry {url:string; nickname:string; mirrors?:string[];}
export interface ScreenShareSources {
  requestId: string;
  sources: {id: string; name: string; kind: 'screen' | 'window'; thumbnail: string | null}[];
}
export interface DesktopUpdateState {
  currentVersion:string;
  latestVersion:string|null;
  publishedAt?:string|null;
  available:boolean;
  phase: 'idle'|'available'|'downloading'|'downloaded'|'installing';
  installOnClose?:boolean;
  progress:number;
  error:string|null;
  checking:boolean;
  checkResult:'success'|'failed'|null;
  revision:number;
}
export interface DesktopWindow {
  captureRegion?: {
    create():Promise<string | null>;
    createLayer?():Promise<string | null>;
    bounds(name:string, rect:Pick<DOMRect, 'x' | 'y' | 'width' | 'height'> | null):Promise<boolean>;
    close(name:string):Promise<void>;
  };
  setCaptureProtection?(enabled:boolean):Promise<boolean>;
  onFocusChanged(receive:(focused:boolean)=>void):()=>void;
  isDecorated():Promise<boolean>;
  isMaximized():Promise<boolean>;
  onResized(receive:()=>void):Promise<()=>void>;
  minimize():Promise<void>;
  toggleMaximize():Promise<void>;
  close():Promise<void>;
}
export interface ServerTrustPrompt {
  id: string;
  kind: 'first' | 'changed' | 'reset';
  name?: string;
  address: string;
  fingerprint?: string;
  previous?: string;
}
export type ServerTrustChoice = 'cancel' | 'trust' | 'reset';

declare global {
  interface Window {
    pulchraDesktop?:{
      onServerTrust?(receive:(prompt:ServerTrustPrompt)=>Promise<ServerTrustChoice>):()=>void;
      readonly platform?:string;manageInstallation?():Promise<void>;openInstallationFolder?():Promise<void>;currentServer?():string|null;currentHost?():{endpoint:string;token:string};server?:string|null;savedServers?:string[]|null;serverFingerprint?(url:string):Promise<string|null>;serverList?():Promise<ServerEntry[]>;serverHistory?():Promise<ServerHistory>;onActiveRoute?(receive:(update:{url:string;result:ServerCheck})=>void):()=>void;onServerDisconnected?(receive:(disconnected:boolean)=>void):()=>void;routeStatus?(primary:string,url:string):Promise<ServerCheck>;serverStatus?(url:string):Promise<ServerCheck | string>;serverChange?(action:string,url:string,nickname?:string,mirrors?:string[]):Promise<ServerEntry[]|undefined>;linkPreview?(url:string):Promise<{url:string;title:string;description:string;image?:string}|null>;hostOrigin?:string;hostToken?:string;parentWindowHandle?:number|null;setUnread?(value:boolean):void;sandboxOrigin:string;window:DesktopWindow;onOpenLink(receive:(uri:string)=>void):()=>void;
      notifications?:{reset():void;show(value:unknown):void;close(id:string):void;onRequest(receive:(method:string,request:{id:string;scope?:string;duration?:number})=>Promise<unknown>):()=>void};
      errorReporting?:{state():Promise<{enabled:boolean;available:boolean}>;set(enabled:boolean):Promise<boolean>};
      channelSelection?:{read(key:string):string|null;save(key:string,channelID:string):boolean};
      screenShare?: {indicator(requestId: string, active: boolean): Promise<boolean>; onSources(receive: (sources: ScreenShareSources) => void): () => void; select(requestId: string, sourceId: string | null): Promise<boolean>};
      updates?:{state():Promise<DesktopUpdateState>;check():Promise<DesktopUpdateState>;onChange(receive:(state:DesktopUpdateState)=>void):()=>void;download():Promise<DesktopUpdateState>;restart():Promise<void>;setInstallOnClose(enabled:boolean):Promise<void>}};
  }
}
