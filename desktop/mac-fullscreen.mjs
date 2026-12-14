export function installMacFullscreen(window) {
  const contents = window.webContents;
  const updateTitlebar = fullscreen => contents.send('desktop:mac-fullscreen', fullscreen);
  window.on('enter-full-screen', () => updateTitlebar(true));
  window.on('leave-full-screen', () => updateTitlebar(false));
  contents.on('dom-ready', () => updateTitlebar(window.isFullScreen()));

  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || input.isAutoRepeat || input.isComposing ||
        input.control || input.meta || input.alt || input.shift || !window.isFullScreen()) return;
    event.preventDefault();
    window.setFullScreen(false);
  });
}
