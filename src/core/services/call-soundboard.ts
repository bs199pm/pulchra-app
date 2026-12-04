import {validSoundbiteId} from './soundbite-audio';

/** Only ephemeral catalog IDs travel on authenticated call peer connections. */
export class CallSoundboardChannel {
  private readonly outgoing: RTCDataChannel;
  private readonly incoming = new Set<RTCDataChannel>();
  private lastReceived = 0;
  private readonly onChannel = (event: RTCDataChannelEvent) => {
    if (event.channel.label !== 'pulchra.call-soundboard.v1') return;
    const channel = event.channel; this.incoming.add(channel);
    channel.addEventListener('close', () => this.incoming.delete(channel));
    channel.addEventListener('message', event => {
      if (!validSoundbiteId(event.data) || Date.now() - this.lastReceived < 1000) return;
      this.lastReceived = Date.now(); this.receive(event.data);
    });
  };
  constructor(private readonly connection: RTCPeerConnection, private readonly receive: (id: string) => void) {
    this.outgoing = connection.createDataChannel('pulchra.call-soundboard.v1', {ordered: false, maxRetransmits: 0});
    connection.addEventListener('datachannel', this.onChannel);
  }
  send(id: string): void {
    if (!validSoundbiteId(id) || this.outgoing.readyState !== 'open' || this.outgoing.bufferedAmount > 4096) return;
    try {this.outgoing.send(id);} catch { /* Peer disconnected. Never replay. */ }
  }
  close(): void {
    this.connection.removeEventListener('datachannel', this.onChannel); this.outgoing.close();
    for (const channel of this.incoming) channel.close(); this.incoming.clear();
  }
}
