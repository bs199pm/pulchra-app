import {drawEmbedCanvas} from './bot-embed-canvas';
import {renderedEmbedStyle} from './bot-embed-css-motion';
import type {BotEmbedNode} from './bot-embed';
import {createEmbedElement, isEmbedSvg} from './bot-embed-svg';
import {applyEmbedAttributes} from './bot-embed-controls';

/** Shared by the desktop component and the bot developer preview. */
export const BOT_EMBED_STYLES = `
/* Native fields and shared pickers use the same live tokens as app controls. */
select, [data-control="channel-select"], [data-control="channel-select-search"] {
  color:var(--foreground, #fafafa)!important;
  background-color:transparent!important;
  border:1px solid var(--input, #ffffff26)!important;
  border-radius:var(--radius-md, 6px)!important;
}
:host-context(.dark) select, :host-context(.dark) [data-control="channel-select"], :host-context(.dark) [data-control="channel-select-search"] {
  background-color:color-mix(in oklab, var(--input, #ffffff26) 30%, transparent)!important;
}
:host-context(.dark) select:hover, :host-context(.dark) [data-control="channel-select"]:hover {
  background-color:color-mix(in oklab, var(--input, #ffffff26) 50%, transparent)!important;
}
select {appearance:none!important;padding:6px 32px 6px 12px!important;}
label:has(> select) {position:relative;}
label:has(> select)::after, [data-control="channel-select"]::after {
  content:""!important;position:absolute!important;right:13px!important;bottom:15px!important;
  width:6px!important;height:6px!important;border-right:1.5px solid var(--muted-foreground, #aaa)!important;
  border-bottom:1.5px solid var(--muted-foreground, #aaa)!important;transform:rotate(45deg)!important;pointer-events:none!important;
}
[data-control="channel-select"]::after {bottom:13px!important;}
select option, [data-control="channel-select-popup"] {
  background-color:var(--popover, #211818)!important;color:var(--popover-foreground, #fafafa)!important;
}
[data-control="channel-select-popup"] {border-color:var(--border, #ffffff26)!important;border-radius:var(--radius-md, 6px)!important;}
[data-control="channel-select-popup"] button {color:var(--popover-foreground, #fafafa)!important;background-color:transparent!important;border-color:transparent!important;}
[data-control="channel-select-popup"] button:hover {background-color:var(--accent, #ffffff15)!important;color:var(--accent-foreground, #fafafa)!important;}
[data-control="channel-select-popup"] .muted {color:var(--muted-foreground, #aaa)!important;}
[data-control="channel-select-popup"] .channel-list {scrollbar-color:auto!important;scrollbar-width:auto!important;}
select:focus-visible, [data-control="channel-select"]:focus-visible, [data-control="channel-select-search"]:focus-visible {
  outline:2px solid var(--ring, #aaa)!important;outline-offset:2px!important;box-shadow:none!important;
}
/* Mirror styles.scss inside the shadow boundary. The app token stays inherited
   so existing cards follow theme changes without being rendered again. */
:host, * {scrollbar-color:auto;scrollbar-width:auto;}
:host::-webkit-scrollbar, *::-webkit-scrollbar {width:8px;height:8px;}
:host::-webkit-scrollbar-track, :host::-webkit-scrollbar-corner,
*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner {background:transparent;}
:host::-webkit-scrollbar-button, :host::-webkit-scrollbar-button:single-button,
*::-webkit-scrollbar-button, *::-webkit-scrollbar-button:single-button {
  display:none!important;width:0!important;min-width:0!important;
  height:0!important;min-height:0!important;border:0;background:transparent;-webkit-appearance:none;
}
:host::-webkit-scrollbar-thumb, *::-webkit-scrollbar-thumb {
  border:2px solid transparent;border-radius:999px;
  background-color:color-mix(in oklch, var(--muted-foreground) 55%, transparent);
  background-clip:content-box;
}
:host::-webkit-scrollbar-thumb:hover, :host::-webkit-scrollbar-thumb:active,
*::-webkit-scrollbar-thumb:hover, *::-webkit-scrollbar-thumb:active {background-color:var(--muted-foreground);}
@layer embed-defaults {
[data-embed-avatar] {display:inline-block;width:32px;height:32px;vertical-align:middle;}
formatted-message,member-name {display:block;}
img { max-width:100%; max-height:480px; object-fit:contain; }
:where(img[data-embed-image-frame]) { width:min(100%,420px); aspect-ratio:16/9; }
canvas { display:block; max-width:100%; height:auto; max-height:480px; object-fit:contain; }
svg { display:block; max-width:100%; max-height:480px; overflow:hidden; }
    :host { display:block; box-sizing:border-box; width:100%;
      overflow:auto; contain:layout paint style; container-type:inline-size; container-name:embed; isolation:isolate; border:1px solid #64748b;
      border-radius:8px; background:transparent; color:#f8fafc; font:14px/1.5 sans-serif; }
    :host > section {padding:8px;outline-offset:-3px;position:relative;}
    :host > section[aria-busy=true]::after {content:"";pointer-events:none;position:absolute;inset:2px 8px auto;
      height:3px;border-radius:3px;background:linear-gradient(90deg,transparent,currentColor,transparent) 100% 0/200% 100%;
      animation:embed-progress 1s ease-in-out infinite alternate;}
    @keyframes embed-progress {to {background-position:0 0;}}
    @media (prefers-reduced-motion:reduce) {:host > section[aria-busy=true]::after {animation:none;background:currentColor;}}
    p[role=status]:empty {display:none;}
    p[role=status] {padding:8px;margin:0;} * {box-sizing:border-box;min-width:0;max-width:100%;overflow-wrap:anywhere;}
    p,h2,h3,pre {margin:0 0 8px;} pre {white-space:pre-wrap;} button,summary {cursor:pointer;}
    button {color:#f8fafc;background:#1e293b;border:1px solid #cbd5e1;border-radius:6px;
      min-height:32px;padding:6px 12px;font:inherit;} :disabled {cursor:not-allowed;opacity:0.6;}
    label {display:flex;flex-direction:column;gap:4px;margin-bottom:8px;}
    input,select,textarea {color:#f8fafc;background:#1e293b;border:1px solid #cbd5e1;border-radius:4px;padding:6px;font:inherit;min-height:32px;}
    textarea {resize:vertical;max-height:480px;} fieldset {min-width:0;} table {table-layout:fixed;width:100%;border-collapse:collapse;}
    input[type=checkbox] {min-height:0;align-self:start;width:20px;height:20px;}
    :focus-visible {outline:2px solid #fff;outline-offset:-2px;box-shadow:0 0 0 4px #111;}
    }
    /* A backdrop root prevents authored filters from sampling app pixels. */
    :host {clip-path:inset(0)!important;position:relative;max-width:640px!important;max-height:480px!important;overflow:auto!important;contain:layout paint style!important;isolation:isolate!important;}
    :host([data-embed-full-width]) {max-width:100%!important;}
    /* The authored card can be narrower than the host. Keep positioned children
       and their paint inside that card, including when the card scrolls. */
    [data-embed-root] {contain:layout paint!important;}
  `;

export function renderBotEmbed(node: BotEmbedNode, document: Document,
  onButton: (element: HTMLButtonElement, node: BotEmbedNode) => void,
  onField?: (node: BotEmbedNode) => HTMLElement): Node {
  if (node.tag === 'text') return document.createTextNode(node.text);
  if (node.field) {
    if (onField) return onField(node);
    const placeholder = document.createElement('p');
    placeholder.textContent = `${node.field.label} (interactive control)`;
    return placeholder;
  }
  const element = createEmbedElement(document,node.tag);
  if (isEmbedSvg(node.tag) || node.tag==='canvas') applyEmbedAttributes(element,node);
  if (node.canvas) drawEmbedCanvas(element as HTMLCanvasElement,node.canvas);
  for (const [name, value] of Object.entries(node.styles)) element.style.setProperty(name, renderedEmbedStyle(name, value));
  for (const child of node.children) element.append(renderBotEmbed(child, document, onButton, onField));
  if (node.tag === 'button') {
    const button = element as HTMLButtonElement;
    button.type = 'button';
    if (node.action) button.dataset['action'] = node.action.id;
    else button.dataset['command'] = node.command!;
    onButton(button, node);
  }
  return element;
}
