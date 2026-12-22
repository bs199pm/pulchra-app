import {isKlipyMedia} from '@core/utils/gif-links';
import {gifBytes} from '@core/runtime/client.mjs';
import {reportError} from '@core/services/report-error';
import { afterRenderEffect, ChangeDetectionStrategy, Component, ComponentRef, computed, ElementRef, inject, Injector, input, Renderer2, RendererStyleFlags2, untracked, ViewContainerRef } from '@angular/core';
import {MessageCodeBlock} from './message-code-block';
import {InlineMessageEmoji} from './inline-message-emoji';
import { Router } from '@angular/router';

import { markdownToHtml } from '@core/utils/markdown.utils';
import {
  UserService,
  type UserID
} from '@core/services/user.service';
import {
  ChannelService,
  type Channel
} from '@core/services/channel.service';
import type { UUIDv4 } from '@core/types/id.types';
import { RoleCatalogService } from '@core/services/role-catalog.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {EmojiShortcodeService, standardEmojiUrl} from '@core/services/emoji-shortcode.service';
import {isEmojiOnly} from '../../utils/emoji-only';
import {MessageBoardService} from '@core/services/message-board.service';
import type {BoardChannel} from '@core/interfaces/message-board';
import {channelMentionPalette, isCommunityRoleID} from '../../utils/message-mentions';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {MentionChannelIcons} from '../media-display/mention-channel-icons';
import {MentionUserAvatars} from '../user-display/mention-user-avatars';

export interface MarkdownPreviewContext {
  users?: Readonly<Record<string, string>>;
  channels?: Readonly<Record<string, string>>;
  roles?: Readonly<Record<string, string>>;
  emojis?: Readonly<Record<string, string>>;
}

function previewEmojiUrl(context: MarkdownPreviewContext, slug: string): string | undefined {
  const image = context.emojis?.[slug];
  return image && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/u.test(image) ? image : standardEmojiUrl(slug);
}

@Component({
  selector: 'markdown-renderer',
  template: '',
  styles: `
    :host {
      display: block;
      overflow-wrap: anywhere;
    }

    :host ::ng-deep .markdown-emoji {
      display: inline-block;
      width: 1.25em;
      height: 1.25em;
      object-fit: contain;
      vertical-align: -0.25em;
    }

    :host.emoji-only { font-size: 2em; }

    :host ::ng-deep .markdown-gif-frame {
      position: relative;
      display: inline-block;
      max-width: 100%;
      vertical-align: middle;
    }

    :host ::ng-deep .markdown-gif {
      display: block;
      max-width: 100%;
      height: auto;
      max-height: 24rem;
      object-fit: contain;
    }

    :host ::ng-deep .markdown-gif-frame:not(.gif-loaded) .markdown-gif,
    :host ::ng-deep .markdown-gif-frame:not(.gif-loaded) .markdown-klipy-watermark,
    :host ::ng-deep .markdown-gif-frame.gif-loaded .markdown-gif-fallback { display: none; }

    :host ::ng-deep .markdown-klipy-watermark {
      position: absolute;
      right: 0.35rem;
      bottom: 0.35rem;
      width: min(22%, 3.25rem);
      max-height: calc(100% - 0.7rem);
      object-fit: contain;
      pointer-events: none;
      user-select: none;
    }
  `,
  host: {
    class: 'markdown-renderer',
    '[class.emoji-only]': 'emojiOnly()',
    '(click)': 'onRendererClick($event)',
    '(keydown.enter)': 'onMentionKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarkdownRendererComponent {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);
  private readonly injector = inject(Injector);
  private readonly codeBlocks: ComponentRef<MessageCodeBlock>[] = [];
  private readonly emojiViews = inject(ViewContainerRef);
  private readonly channelIcons = new MentionChannelIcons(this.emojiViews);
  private readonly userAvatars = new MentionUserAvatars(this.emojiViews);
  private emojiComponents = new Map<string, ComponentRef<InlineMessageEmoji>[]>();
  // Notification previews use supplied snapshots and need no account subscriptions.
  private get router(): Router { return this.injector.get(Router); }
  private get userService(): UserService { return this.injector.get(UserService); }
  private get channelService(): ChannelService { return this.injector.get(ChannelService); }
  private get roleCatalog(): RoleCatalogService { return this.injector.get(RoleCatalogService); }
  private get emojis(): EmojiShortcodeService { return this.injector.get(EmojiShortcodeService); }
  private get communityRoles(): CommunityRoleCatalogService { return untracked(() => this.injector.get(CommunityRoleCatalogService)); }
  private get boards(): MessageBoardService { return this.injector.get(MessageBoardService); }

  readonly markdown = input('');
  readonly renderLinks = input(true);
  readonly previewContext = input<MarkdownPreviewContext | null>(null);
  /** Labels supplied by the message's community, including when it is not selected. */
  readonly userMentionNames = input<Readonly<Record<string, string>>>({});
  readonly enlargeEmojiOnly = input(false);
  readonly emojiOnly = computed(() => this.enlargeEmojiOnly() && isEmojiOnly(this.markdown(), slug => this.emojis.known(slug)));
  // PM's formatter emits a small fixed vocabulary. Materialize that vocabulary
  // as elements and text nodes, keeping markup strings out of browser sinks.
  readonly renderedHtml = computed(() => {
    const preview = this.previewContext();
    if (preview) return markdownToHtml(this.markdown(), id => preview.users?.[id], id => preview.channels?.[id],
      id => preview.roles?.[id], () => undefined, slug => previewEmojiUrl(preview, slug));
    return markdownToHtml(
        this.markdown(),
        userID => this.userMentionName(userID),
        channelID => this.accessibleBoardChannel(channelID)?.name,
        roleID => isCommunityRoleID(roleID)
          ? this.communityRoles.getRole(roleID)?.name
          : this.roleCatalog.getRole(roleID)?.displayName,
        roleID => isCommunityRoleID(roleID)
          ? this.communityRoles.getRole(roleID)?.color ?? undefined
          : this.roleCatalog.getRole(roleID)?.color,
        slug => this.emojis.known(slug) ? '' : undefined
      );
  });

  constructor() {
    afterRenderEffect(onCleanup => {
      const gifController=new AbortController(), gifUrls=new Set<string>();
      onCleanup(()=>{gifController.abort();for(const url of gifUrls)URL.revokeObjectURL(url);});
      // Keep decoded images alive when names, mentions, or message text change.
      // The view container owns their lifetime; discard only removed occurrences.
      const previousEmojis = this.emojiComponents;
      this.emojiComponents = new Map();
      const root = this.element.nativeElement;
      const preview = this.previewContext() !== null;
      const formatted = this.renderedHtml();
      const renderLinks = this.renderLinks();
      this.channelIcons.begin();
      this.userAvatars.begin();
      while (root.firstChild) this.renderer.removeChild(root, root.firstChild);
      const stack: HTMLElement[] = [root];
      for (const token of formatted.match(/<\/?[a-z][^>]*>|[^<]+/giu) ?? []) {
        if (!token.startsWith('<')) {
          this.renderer.appendChild(stack.at(-1), this.renderer.createText(decodeFormattedText(token)));
          continue;
        }
        const match = /^<(\/)?([a-z][a-z0-9]*)([^>]*)>$/iu.exec(token);
        if (!match || !/^(?:span|strong|em|del|u|ul|ol|li|div|br|button|img|h[1-6]|a|pre|code)$/u.test(match[2])) continue;
        const tag = match[2];
        if (!renderLinks && tag === 'img' && /markdown-(?:gif|klipy-watermark)/u.test(match[3])) continue;
        if (match[1]) { if (stack.length > 1 && stack.at(-1)?.tagName.toLowerCase() === ((preview && tag === 'button') || (!renderLinks && tag === 'a') ? 'span' : tag)) stack.pop(); continue; }
        const element = this.renderer.createElement((preview && tag === 'button') || (!renderLinks && tag === 'a') ? 'span' : tag) as HTMLElement;
        if (tag === 'pre' && !preview) this.renderer.setAttribute(element, 'tabindex', '0');
        for (const attribute of match[3].matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/giu)) {
          const name = attribute[1];
          const value = decodeFormattedText(attribute[2]);
          if (!renderLinks && tag === 'a' && name === 'class') continue;
          if (/^(?:class|type|alt|loading|referrerpolicy|draggable|aria-[a-z-]+|data-[a-z-]+)$/u.test(name)) {
            this.renderer.setAttribute(element, name, value);
          } else if (tag === 'ol' && name === 'start' && /^\d+$/u.test(value)) {
            this.renderer.setAttribute(element, name, value);
          } else if (renderLinks && !preview && tag === 'a' && name === 'href' && /^https?:\/\/[^\s<>"']+$/u.test(value)) {
            this.renderer.setAttribute(element, 'href', value);
            this.renderer.setAttribute(element, 'target', '_blank');
            this.renderer.setAttribute(element, 'rel', 'noopener noreferrer');
          } else if (name === 'src' && !(preview && element.classList.contains('markdown-gif')) && ((!preview && /^https:\/\//u.test(value)) || /^\/(?!\/)/u.test(value))) {
            this.renderer.setAttribute(element, name, value);
          } else if (name === 'style') {
            for (const declaration of value.split(';')) {
              const separator = declaration.indexOf(':');
              const property = declaration.slice(0, separator).trim();
              const color = declaration.slice(separator + 1).trim();
              if (/^(?:color|background-color|--role-mention-color|--markdown-(?:effect-delay|explode-x|explode-y|explode-rotation))$/u.test(property)
                && /^(?:#[a-f0-9]{3,8}|-?\d+(?:\.\d+)?(?:ms|em|deg)?)$/iu.test(color)) {
                this.renderer.setStyle(element, property, color, RendererStyleFlags2.DashCase);
              }
            }
          }
        }
        if (tag === 'img' && element.classList.contains('markdown-gif')) {
          if (preview) continue;
          const frame = stack.at(-1)!;
          element.addEventListener('load', () => frame.classList.add('gif-loaded'), {once:true});
          element.addEventListener('error', () => frame.classList.remove('gif-loaded'), {once:true});
          const source=element.getAttribute('data-gif-url');
          if (isKlipyMedia(source)) {
            this.renderer.setAttribute(element,'src',source);
          } else if (source) void gifBytes(source,gifController.signal).then(bytes=>{
            if(gifController.signal.aborted)return;
            const url=URL.createObjectURL(new Blob([bytes],{type:'image/gif'}));gifUrls.add(url);
            this.renderer.setAttribute(element,'src',url);
          }).catch(()=>{});
        }
        if (tag === 'img' && element.classList.contains('markdown-emoji')) {
          const slug = element.dataset['emojiSlug'] ?? '';
          const context = this.previewContext();
          const emoji = previousEmojis.get(slug)?.shift()
            ?? untracked(() => this.emojiViews.createComponent(InlineMessageEmoji));
          const occurrences = this.emojiComponents.get(slug) ?? [];
          occurrences.push(emoji);
          this.emojiComponents.set(slug, occurrences);
          emoji.setInput('slug', slug);
          emoji.setInput('label', element.getAttribute('alt') ?? '');
          emoji.setInput('resolve', () => context ? previewEmojiUrl(context, slug) : this.emojis.resolve(slug));
          this.renderer.appendChild(stack.at(-1), emoji.location.nativeElement);
          continue;
        }
        if (!preview && element.classList.contains('markdown-channel-mention') && element.dataset['channelId']) {
          const channel = this.accessibleBoardChannel(element.dataset['channelId']);
          const palette = channelMentionPalette(channel && 'mentionColor' in channel ? channel.mentionColor : undefined);
          if (palette) {
            this.renderer.setStyle(element, '--channel-mention-color', palette.color, RendererStyleFlags2.DashCase);
            this.renderer.setStyle(element, '--channel-mention-background', palette.background, RendererStyleFlags2.DashCase);
            this.renderer.setStyle(element, '--channel-mention-hover-background', palette.hoverBackground, RendererStyleFlags2.DashCase);
          }
        }
        if (!preview && element.classList.contains('markdown-mention') && !stack.some(parent => parent.tagName === 'BUTTON') &&
          (element.dataset['channelId'] || element.dataset['userId'] && this.userMentionLinkAccountID(element.dataset['userId']))) {
          this.renderer.setAttribute(element, 'role', 'link');
          this.renderer.setAttribute(element, 'tabindex', '0');
        }
        this.renderer.appendChild(stack.at(-1), element);
        if (tag !== 'br' && tag !== 'img') stack.push(element);
      }
      if (!preview) for (const mention of root.querySelectorAll<HTMLElement>('.markdown-channel-mention')) {
        const channel = this.accessibleBoardChannel(mention.dataset['channelId'] ?? '');
        const mediaID = channel && 'stillMediaID' in channel ? channel.stillMediaID ?? channel.mediaID : channel?.mediaID;
        if (channel && mediaID) mention.replaceChildren('#', this.channelIcons.get(channel.channelID, mediaID), (mention.textContent ?? '').slice(1));
      }
      this.channelIcons.end();
      if (!preview) for (const mention of root.querySelectorAll<HTMLElement>('.markdown-mention[data-user-id]')) {
        const userID = mention.dataset['userId']!;
        mention.replaceChildren(this.userAvatars.get(userID), mention.textContent ?? '');
      }
      this.userAvatars.end();
      if (!preview) for (const mention of root.querySelectorAll<HTMLElement>('.markdown-role-mention')) {
        const role = this.communityRoles.getRole(mention.dataset['roleId'] ?? '');
        const palette = channelMentionPalette(role?.color);
        if (palette) {
          this.renderer.setStyle(mention, '--channel-mention-color', palette.color, RendererStyleFlags2.DashCase);
          this.renderer.setStyle(mention, '--channel-mention-background', palette.background, RendererStyleFlags2.DashCase);
          this.renderer.setStyle(mention, '--channel-mention-hover-background', palette.hoverBackground, RendererStyleFlags2.DashCase);
        }
        const iconUrl = roleIconUrl(role?.icon_image);
        if (iconUrl) {
          const icon = root.ownerDocument.createElement('img');
          icon.className = 'editor-role-icon';
          icon.src = iconUrl;
          icon.alt = '';
          icon.width = icon.height = 14;
          icon.draggable = false;
          mention.replaceChildren('@', icon, (mention.textContent ?? '').slice(1));
        }
      }
      const blocks = Array.from(root.querySelectorAll<HTMLElement>('pre.markdown-code-block'));
      blocks.forEach((block, index) => {
        const component = this.codeBlocks[index] ?? untracked(() => this.emojiViews.createComponent(MessageCodeBlock));
        this.codeBlocks[index] = component;
        component.setInput('code', block.textContent ?? '');
        component.setInput('language', block.dataset['language'] ?? '');
        component.setInput('interactive', !preview);
        block.replaceWith(component.location.nativeElement);
      });
      for (const component of this.codeBlocks.splice(blocks.length)) component.destroy();
      for (const occurrences of previousEmojis.values()) for (const emoji of occurrences) emoji.destroy();
    });
  }

  onMentionKeydown(event: Event): void {
    if (event.target instanceof Element && event.target.closest('.markdown-mention[role="link"]')) this.onRendererClick(event);
  }

  onRendererClick(event: Event): void {
    if (this.previewContext()) return;
    const target = event.target;

    if (!(target instanceof Element)) {
      return;
    }

    const mention = target.closest<HTMLElement>('.markdown-mention');
    const mentionedChannelID = mention?.dataset['channelId'];
    const mentionedUserID = mention?.dataset['userId'];

    if (mentionedChannelID) {
      const channel = this.accessibleBoardChannel(mentionedChannelID);

      if (!channel) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (isCommunityChannelID(mentionedChannelID)) {
        const community = this.boards.prototype.activeCommunity()?.community_id;
        if (!community) return;
        const destination = ['/a/c', community];
        const inCommunity = this.router.isActive(this.router.createUrlTree(destination), {
          paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored',
        });
        const params = this.router.parseUrl(this.router.url).queryParams;
        if (inCommunity && this.boards.selectedChannel()?.channelID === mentionedChannelID
            && !params['view'] && (params['tab'] ?? 'messages') === 'messages') return;
        void this.router.navigate(destination, {
          queryParams: {selectedChannelID: mentionedChannelID, tab: 'messages', selectedMessageID: null, view: null, channelTab: null},
          queryParamsHandling: inCommunity ? 'merge' : 'replace',
        });
      } else {
        void this.router.navigate(['/a/home'], {
          queryParams: {selectedChannelID: mentionedChannelID, channelTab: 'messages'},
          queryParamsHandling: 'merge',
        });
      }
      return;
    }

    if (mentionedUserID) {
      const accountID = this.userMentionLinkAccountID(mentionedUserID);
      if (!accountID) return;
      event.preventDefault();
      event.stopPropagation();
      void this.userService.getUserProfile(accountID).then(user => this.router.navigate(['/a/u', user.username])).catch(error => reportError(error, 'mention-profile'));
      return;
    }

    const spoiler = target.closest<HTMLButtonElement>('button.markdown-spoiler');

    if (!spoiler) {
      return;
    }

    const content = spoiler.querySelector<HTMLElement>('.markdown-spoiler-content');
    const isRevealed = spoiler.classList.toggle('is-revealed');

    spoiler.setAttribute('aria-expanded', String(isRevealed));

    if (isRevealed) {
      spoiler.removeAttribute('aria-label');
    } else {
      spoiler.setAttribute('aria-label', 'Reveal spoiler');
    }

    content?.setAttribute('aria-hidden', String(!isRevealed));
  }

  private userMentionAccountID(userID: string): string | undefined {
    if (!userID.startsWith('profile05_')) return userID;
    if (this.boards.currentUser()?.userID === userID) return this.userService.myUser()?.userID;
    return this.boards.prototype.communityRealtime().find(profile => !profile.departed
      && profile.identity_id === userID.slice('profile05_'.length))?.account_profile_id ?? undefined;
  }

  private userMentionLinkAccountID(userID: string): string | undefined {
    if (userID.startsWith('profile05_') && this.boards.prototype.communityRealtime().some(profile =>
      !profile.departed && profile.identity_id === userID.slice('profile05_'.length) && profile.is_bot)) {
      return undefined;
    }
    return this.userMentionAccountID(userID);
  }

  private userMentionName(userID: string): string | undefined {
    const supplied = this.userMentionNames()[userID];
    if (supplied !== undefined) return supplied;
    const accountID = this.userMentionAccountID(userID);
    return (accountID ? this.userService.getUserByID(accountID as UserID)?.displayName : undefined)
      ?? (userID.startsWith('profile05_') ? this.boards.userByID(userID)?.displayName : undefined);
  }

  private accessibleBoardChannel(channelID: string): Channel | BoardChannel | undefined {
    if (isCommunityChannelID(channelID)) return this.boards.boardChannels()
      .find(channel => channel.channelID === channelID && !channel.internal && ((channel.permissions ?? 1) & 1) !== 0);
    let channel: Channel | undefined;

    try {
      channel = this.channelService.getChannelByID(channelID as UUIDv4);
    } catch (caughtError) {reportError(caughtError,'markdown-renderer.ts:262');
      return undefined;
    }

    return channel?.kind === 'board' ? channel : undefined;
  }
}

function isCommunityChannelID(id: string): boolean {
  return id.startsWith('scope_') || id.startsWith('channel05_');
}

function decodeFormattedText(value: string): string {
  const entities: Readonly<Record<string, string>> = {'&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'"};
  return value.replace(/&(?:amp|lt|gt|quot|#39);/gu, entity => entities[entity]);
}
