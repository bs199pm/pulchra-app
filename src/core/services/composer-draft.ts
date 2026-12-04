import {signal} from '@angular/core';

export interface DraftContent<Attachment, Reply> {
  readonly text: string;
  readonly attachments: readonly Attachment[];
  readonly replyTo: Reply | null;
  readonly silentMentions: boolean;
}

/** Shared composer state and acknowledgement policy; payloads stay transport-specific. */
export class ComposerDraft<Attachment, Reply> {
  readonly text = signal('');
  readonly attachments = signal<readonly Attachment[]>([]);
  readonly replyTo = signal<Reply | null>(null);
  readonly silentMentions = signal(false);
  readonly sending = signal(false);
  private pendingSends = 0;

  constructor(private readonly sameAttachment: (a: Attachment, b: Attachment) => boolean = Object.is) {}

  snapshot(): DraftContent<Attachment, Reply> {
    return {text: this.text(), attachments: [...this.attachments()],
      replyTo: this.replyTo(), silentMentions: this.silentMentions()};
  }

  replace(content: DraftContent<Attachment, Reply>): void {
    this.text.set(content.text);
    this.attachments.set(content.attachments);
    this.replyTo.set(content.replyTo);
    this.silentMentions.set(content.silentMentions);
  }

  clear(): void {
    this.replace({text: '', attachments: [], replyTo: null, silentMentions: false});
  }

  isEmpty(): boolean {
    return !this.text() && this.attachments().length === 0 && this.replyTo() === null;
  }

  private matches(content: DraftContent<Attachment, Reply>): boolean {
    const attachments = this.attachments();
    return this.text() === content.text && this.replyTo() === content.replyTo
      && this.silentMentions() === content.silentMentions
      && attachments.length === content.attachments.length
      && attachments.every((attachment, index) => this.sameAttachment(attachment, content.attachments[index]));
  }

  /** A late failure may restore a cleared editor, but must never replace a newer draft. */
  restore(content: DraftContent<Attachment, Reply>): boolean {
    if (!this.isEmpty() && !this.matches(content)) return false;
    this.replace(content);
    return true;
  }

  async send(content: DraftContent<Attachment, Reply>, operation: () => Promise<boolean>): Promise<{
    sent: boolean; cleared: boolean;
  }> {
    this.pendingSends++;
    this.sending.set(true);
    try {
      const sent = await operation();
      const cleared = sent && this.matches(content);
      if (cleared) this.clear();
      return {sent, cleared};
    } finally {
      this.pendingSends--;
      this.sending.set(this.pendingSends > 0);
    }
  }
}

/** Keyed draft instances; invalidation makes reactive consumers resolve a fresh instance. */
export class ComposerDraftStore<Draft> {
  private readonly entries = new Map<string, Draft>();
  private readonly generation = signal(0);

  constructor(private readonly create: () => Draft) {}

  get(key: string): Draft {
    this.generation();
    let draft = this.entries.get(key);
    if (!draft) { draft = this.create(); this.entries.set(key, draft); }
    return draft;
  }

  delete(key: string): void {
    if (this.entries.delete(key)) this.generation.update(value => value + 1);
  }

  clear(): void {
    this.entries.clear();
    this.generation.update(value => value + 1);
  }
}
