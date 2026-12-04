// BrowserWindow focus is authoritative: entering a child iframe also emits a
// renderer window blur, but must not engage the account focus shield.
export function installDesktopFocus(window) {
  window.on('blur', () => window.webContents.send('desktop:focus', false));
  window.on('focus', () => window.webContents.send('desktop:focus', true));
}
