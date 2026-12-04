import type {DesktopWindow} from '@core/interfaces/desktop';

export function listenWindowFocus(target: Window, desktop: DesktopWindow | null, receive: (focused: boolean) => void): () => void {
  if (desktop) return desktop.onFocusChanged(receive);
  // Browser previews have no native window bridge. Moving into an iframe is
  // still focus within this document; hiding the tab is always focus loss.
  const blur = () => { if (!target.document.hasFocus()) receive(false); };
  const focus = () => receive(true);
  const visibility = () => { if (target.document.hidden) receive(false); };
  target.addEventListener('blur', blur);
  target.addEventListener('focus', focus);
  target.document.addEventListener('visibilitychange', visibility);
  return () => {
    target.removeEventListener('blur', blur);
    target.removeEventListener('focus', focus);
    target.document.removeEventListener('visibilitychange', visibility);
  };
}
