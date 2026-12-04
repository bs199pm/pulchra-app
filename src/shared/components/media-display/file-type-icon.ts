import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideFile, lucideFileText, lucideFileSpreadsheet, lucideFileChartColumn, lucideFileArchive, lucideFileCode, lucideImage, lucideMusic, lucideFilm} from '@ng-icons/lucide';

export function fileAppearance(name: string, mime = '') {
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const label = /^[a-z0-9]{1,8}$/.test(extension) ? extension.toUpperCase() : 'File';
  if (extension === 'pdf' || mime === 'application/pdf') return {label: 'PDF', icon: 'lucideFileText', tone: 'pdf'};
  if (/^(xlsx?|xlsm|csv|tsv|ods|numbers)$/.test(extension) || /spreadsheet|excel/.test(mime)) return {label, icon: 'lucideFileSpreadsheet', tone: 'sheet'};
  if (/^(pptx?|ppsx?|odp|key)$/.test(extension) || /presentation|powerpoint/.test(mime)) return {label, icon: 'lucideFileChartColumn', tone: 'slides'};
  if (/^(zip|rar|7z|tar|gz|bz2|xz|tgz|zst)$/.test(extension) || /zip|compressed|archive/.test(mime)) return {label, icon: 'lucideFileArchive', tone: 'archive'};
  if (/^(js|jsx|ts|tsx|json|html?|css|scss|py|rs|go|java|c|cpp|h|cs|sh|sql|xml|ya?ml|toml)$/.test(extension)) return {label, icon: 'lucideFileCode', tone: 'code'};
  if (/^(docx?|odt|rtf|txt|md|pages|epub)$/.test(extension) || mime.startsWith('text/') || /wordprocessing|msword/.test(mime)) return {label, icon: 'lucideFileText', tone: 'document'};
  if (mime.startsWith('image/') || /^(png|jpe?g|gif|webp|svg|avif|heic|tiff?|bmp|psd)$/.test(extension)) return {label, icon: 'lucideImage', tone: 'document'};
  if (mime.startsWith('audio/') || /^(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(extension)) return {label, icon: 'lucideMusic', tone: 'code'};
  if (mime.startsWith('video/') || /^(mp4|mov|webm|mkv|avi|m4v)$/.test(extension)) return {label, icon: 'lucideFilm', tone: 'code'};
  return {label, icon: 'lucideFile', tone: 'generic'};
}

@Component({
  selector: 'file-type-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  providers: [provideIcons({lucideFile, lucideFileText, lucideFileSpreadsheet, lucideFileChartColumn, lucideFileArchive, lucideFileCode, lucideImage, lucideMusic, lucideFilm})],
  host: {'[attr.data-tone]': 'appearance().tone', 'aria-hidden': 'true'},
  template: '<ng-icon [name]="appearance().icon" />',
  styles: `
    :host { --file-color: var(--muted-foreground); display: grid; place-items: center; width: 2.5rem; height: 2.5rem; flex: 0 0 2.5rem; border-radius: .5rem; color: var(--file-color); background: color-mix(in srgb, var(--file-color) 10%, transparent); }
    :host([data-tone=pdf]) { --file-color: var(--destructive); }
    :host([data-tone=document]) { --file-color: var(--info); }
    :host([data-tone=sheet]) { --file-color: var(--success); }
    :host([data-tone=slides]), :host([data-tone=archive]) { --file-color: var(--warning); }
    :host([data-tone=code]) { --file-color: var(--primary); }
    ng-icon { font-size: 1.25rem; }
  `,
})
export class FileTypeIcon {
  readonly name = input.required<string>();
  readonly mime = input('');
  readonly appearance = computed(() => fileAppearance(this.name(), this.mime()));
}
