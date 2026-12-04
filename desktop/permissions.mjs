import {uiOrigin} from './origin.mjs';
export function installDesktopPermissions(window, origin) {
  const allowed=(contents,permission,requestingUrl,isMainFrame)=>
    contents===window.webContents && isMainFrame && URL.canParse(requestingUrl)
      && uiOrigin(requestingUrl)===origin
      && (permission==='media' || permission==='display-capture' || permission==='speaker-selection' || permission==='clipboard-sanitized-write' || permission==='fullscreen');
  window.webContents.session.setPermissionCheckHandler((contents,permission,requestingOrigin,details)=>
    allowed(contents,permission,details.requestingUrl??requestingOrigin,details.isMainFrame));
  window.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>{
    callback(allowed(contents,permission,details.requestingUrl,details.isMainFrame));
  });
}
