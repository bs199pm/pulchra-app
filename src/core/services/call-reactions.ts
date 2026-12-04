/** Ephemeral reactions travel on the existing authenticated call peer connection. */
export class CallReactionChannel {
  private readonly outgoing: RTCDataChannel;
  private readonly incoming = new Set<RTCDataChannel>();
  private lastReceived = 0;
  private readonly onChannel = (event: RTCDataChannelEvent) => {
    if (event.channel.label !== 'pulchra.call-reactions.v1') return;
    const channel = event.channel;
    this.incoming.add(channel);
    channel.addEventListener('close', () => this.incoming.delete(channel));
    channel.addEventListener('message', event => {
      if (!validCallEmoji(event.data) || Date.now() - this.lastReceived < 150) return;
      this.lastReceived = Date.now();
      this.receive(event.data);
    });
  };

  constructor(private readonly connection: RTCPeerConnection, private readonly receive: (emoji: string) => void) {
    this.outgoing = connection.createDataChannel('pulchra.call-reactions.v1', {ordered: false, maxRetransmits: 0});
    connection.addEventListener('datachannel', this.onChannel);
  }

  send(emoji: string): void {
    if (!validCallEmoji(emoji) || this.outgoing.readyState !== 'open' || this.outgoing.bufferedAmount > 4096) return;
    // Closing a peer can race a click; reactions are intentionally not replayed.
    try { this.outgoing.send(emoji); } catch { /* Peer disconnected. */ }
  }

  close(): void {
    this.connection.removeEventListener('datachannel', this.onChannel);
    this.outgoing.close();
    for (const channel of this.incoming) channel.close();
    this.incoming.clear();
  }
}

export function validCallEmoji(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    && !/[\u0000-\u001f\u007f]/u.test(value);
}
