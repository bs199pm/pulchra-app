import {ChangeDetectionStrategy, Component, computed, input, output} from '@angular/core';
import {CodeLanguageIcon} from '../markdown-renderer/code-language-icon';
import {codeBlockHeading} from '../../utils/code-block-heading';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmCodeBlockImports} from '@spartan-ng/helm/code-block';

/** Spartan frame around the editor-owned pre; the header is never message text. */
@Component({
  selector: 'editable-code-block',
  imports: [HlmCodeBlockImports, HlmSelectImports, CodeLanguageIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'block min-w-0 my-2', 'data-editor-code-block': ''},
  template: `
    <hlm-code-block>
      <hlm-code-block-header contenteditable="false" class="select-none">
        <hlm-code-block-title class="flex items-center"><code-language-icon [icon]="heading().icon" />
          <label class="sr-only" [for]="languageID">Code language</label>
          <hlm-select data-code-language [value]="selectedLanguage()" [itemToString]="languageLabel"
            (stateChanged)="menuOpen = $event === 'open'" (valueChange)="chooseLanguage($event ?? '')"
            (keydown)="$event.stopPropagation()">
            <hlm-select-trigger [buttonId]="languageID" size="sm" class="border-0 shadow-none font-medium"
              (pointerdown)="languageOpened.emit()" (focusin)="languageOpened.emit()">
              <span>{{ languageLabel(selectedLanguage()) }}</span>
            </hlm-select-trigger>
            <hlm-select-content *hlmSelectPortal aria-label="Code language" class="max-h-64">
              @if (!knownLanguage()) { <hlm-select-item [value]="language()"><code-language-icon [icon]="heading().icon" />{{ heading().label }}</hlm-select-item> }
              @for (choice of languages; track choice.value) {
                <hlm-select-item [value]="choice.value"><code-language-icon [icon]="choice.icon" />{{ choice.label }}</hlm-select-item>
              }
            </hlm-select-content>
          </hlm-select>
        </hlm-code-block-title>
      </hlm-code-block-header>
      <div class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)]">
        <div contenteditable="false" aria-hidden="true"
          class="select-none text-muted-foreground font-mono text-sm leading-relaxed pt-2 pb-3 ps-3 text-end">
          @for (line of lines(); track line) { <div>{{ line }}</div> }
        </div>
        <ng-content />
      </div>
    </hlm-code-block>
  `,
})
export class EditableCodeBlock {
  private static nextID = 0;
  readonly languageID = `code-language-${EditableCodeBlock.nextID++}`;
  menuOpen = false;
  readonly languageLabel = (value: unknown) => this.languages.find(choice => choice.value === value)?.label ?? codeBlockHeading(String(value ?? '')).label;
  readonly language = input('');
  readonly languageOpened = output<void>();
  readonly languageChanged = output<string>();
  readonly languages = ['', 'bash', 'sh', 'powershell', 'js', 'ts', 'jsx', 'tsx', 'python', 'html', 'css', 'scss', 'json', 'sql', 'rust', 'go', 'java', 'c', 'cpp', 'csharp', 'yaml', 'markdown']
    .map(value => ({value, ...codeBlockHeading(value)}));
  readonly selectedLanguage = computed(() => ['text', 'txt'].includes(this.language().toLowerCase()) ? '' : this.language());
  readonly knownLanguage = computed(() => this.languages.some(choice => choice.value === this.selectedLanguage()));
  chooseLanguage(value: string): void {
    if (value !== this.selectedLanguage()) this.languageChanged.emit(value);
  }
  readonly lineCount = input(1);
  readonly lines = computed(() => Array.from({length: this.lineCount()}, (_, i) => i + 1));
  readonly heading = computed(() => codeBlockHeading(this.language()));
}
