import {inject, Injectable} from '@angular/core';
import {SDK_REQUEST} from './standard-library-bridge';
import {administrationRequest, administrationResponse} from './administration-codec';
export interface ChannelStorageStats {
  kind: 'channel_storage'; observed_ms: string; total_bytes: string;
  message_bytes: string; attachment_bytes: string; reaction_bytes: string; overhead_bytes: string;
  history_bytes: (string | null)[]; change_24h_bytes: string | null;
}
const decimal = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= 18446744073709551615n;
@Injectable({providedIn: 'root'})
export class ChannelStorageClient {
  private readonly invoke = inject(SDK_REQUEST);
  async read(community: string, channel: string): Promise<ChannelStorageStats | 'unauthorized' | null> {
    if (!/^[0-9a-f]{64}$/.test(channel)) return null;
    try {
      const raw = await this.invoke('permission.administration', administrationRequest({community_id: community, operation: {kind:'channel_storage', channel_id:channel}}));
      const envelope = administrationResponse(raw) as {value?: any};
      const v = envelope?.value;
      if (v?.kind === 'error' && v.code === 'unauthorized') return 'unauthorized';
      if (v?.kind !== 'channel_storage' || !['observed_ms','total_bytes','message_bytes','attachment_bytes','reaction_bytes','overhead_bytes'].every(key => decimal(v[key]))) return null;
      if (!Array.isArray(v.history_bytes) || v.history_bytes.length !== 8 || !v.history_bytes.every((x:unknown) => x === null || decimal(x))) return null;
      if (v.change_24h_bytes !== null && !(typeof v.change_24h_bytes === 'string' && /^-?(0|[1-9][0-9]{0,19})$/.test(v.change_24h_bytes))) return null;
      if (BigInt(v.total_bytes) !== BigInt(v.message_bytes)+BigInt(v.attachment_bytes)+BigInt(v.reaction_bytes)+BigInt(v.overhead_bytes)) return null;
      return v;
    } catch { return null; }
  }
}
