import type {CallActivity} from '@core/interfaces/call-activity-view';

/** Connect the loaded SDK runner served with its own document policy.
 * SDK mountCallActivity uses srcdoc, which inherits the parent app's CSP.
 */
export function connectActivityFrame(frame: HTMLIFrameElement, activity: CallActivity,
  observeAudio?: (publish: (levels: number[]) => void) => () => void): () => void {
  const channel = new MessageChannel();
  let closed = false;
  channel.port1.onmessage = async ({data}) => {
    if (closed || !data) return;
    if (data.type === 'activity-pointer') {
      if (['pointerdown', 'click', 'auxclick', 'contextmenu'].includes(data.event) && frame.isConnected) {
        // Iframe events do not bubble into the app. Target the frame so normal
        // popover/CDK outside-click handling retains its containment rules.
        frame.dispatchEvent(new PointerEvent(data.event, {bubbles: true, composed: true}));
      }
      return;
    }
    if (typeof data.id !== 'string') return;
    try {
      const value = data.kind === 'resource'
        ? await activity.resource(data.args?.path) : await activity.request(data.method, data.args);
      if (!closed) channel.port1.postMessage({id: data.id, value});
    } catch (error) {
      if (!closed) channel.port1.postMessage({id: data.id, error: error instanceof Error ? error.message : 'Activity unavailable.'});
    }
  };
  const stopEvents = activity.onEvent((name, value) => channel.port1.postMessage({type: 'event', name, value}));
  const stopAudio = observeAudio?.(levels => channel.port1.postMessage({type: 'audio-levels', levels}));
  frame.contentWindow?.postMessage({type: 'open-activity', html: activity.page?.html}, '*', [channel.port2]);
  return () => {
    if (closed) return;
    closed = true;
    stopEvents(); stopAudio?.();
    channel.port1.postMessage({type: 'close'}); channel.port1.close();
  };
}
