// Reuse one element per cue so bursts cannot accumulate unbounded audio players.
const players = new Map();
export function playUiSound(name) {
  if (!['notification', 'vc-join', 'vc-leave'].includes(name) || typeof Audio === 'undefined') return;
  try {
    let audio = players.get(name);
    if (!audio) {
      audio = new Audio(new URL(`sounds/${name}.wav`, document.baseURI).href);
      players.set(name, audio);
    }
    audio.currentTime = 0;
    void audio.play().catch(() => {}); // Browser autoplay policy must not break delivery.
  } catch { /* Audio output is optional; the notification/call still works. */ }
}

// One tracker per call. Initial membership is a baseline, not a series of joins.
export function callRosterSounds(identityId, play = playUiSound) {
  let previous;
  return participants => {
    const current = new Set(participants.map(p => p.identityId).filter(id => id !== identityId));
    if (previous) {
      if ([...current].some(id => !previous.has(id))) play('vc-join');
      if ([...previous].some(id => !current.has(id))) play('vc-leave');
    }
    previous = current;
  };
}
