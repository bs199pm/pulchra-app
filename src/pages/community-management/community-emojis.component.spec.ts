import axe from 'axe-core';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunityEmojisComponent} from './community-emojis.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';

describe('Community emoji management', () => {
  const id = `ce_${'a'.repeat(28)}`;
  const scope = signal<object | null>({id: 'community'});
  const entries = signal([{id, name: 'wave'}]);
  const remove = vi.fn().mockResolvedValue(undefined);
  const pick = vi.fn();
  const upload = vi.fn().mockResolvedValue(undefined);
  const rename = vi.fn().mockResolvedValue(undefined);
  beforeEach(() => {
    scope.set({id: 'community'}); entries.set([{id, name: 'wave'}]); vi.clearAllMocks(); rename.mockReset().mockResolvedValue(undefined); upload.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({providers: [
      {provide: CommunityManagementContext, useValue: {scope, capabilities: () => ({kind: 'capabilities', effective_permissions: '1024'})}},
      {provide: CommunityEmojiService, useValue: {available: () => true, entries, imageUrl: () => '', scopeToken: () => scope() ? 'community:1' : ':2', refreshAfterChange: async () => {}, remove, upload, rename}},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: pick}},
    ]});
  });
  it('preserves search and pagination when the emoji section is collapsed', async () => {
    entries.set(Array.from({length:26}, (_,i) => ({id:`emoji-${i}`, name:`entry_${i}`})));
    const fixture=TestBed.createComponent(CommunityEmojisComponent);await fixture.whenStable();
    const root=fixture.nativeElement as HTMLElement;
    const search=root.querySelector<HTMLInputElement>('[aria-label="Search emojis"]')!;
    search.value='entry';search.dispatchEvent(new Event('input'));await fixture.whenStable();
    const pagination=root.querySelector('app-table-pagination')!;
    pagination.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click();await fixture.whenStable();
    const toggle=root.querySelector<HTMLButtonElement>('#community-emojis-title button')!;
    toggle.click();await fixture.whenStable();
    expect(root.querySelector<HTMLElement>('#emoji-table-content')!.hidden).toBe(true);
    toggle.click();await fixture.whenStable();
    expect(root.querySelector<HTMLInputElement>('[aria-label="Search emojis"]')!.value).toBe('entry');
    expect(pagination.textContent).toContain('26\u201326 of 26');
  });
  it('requires confirmation, allows cancellation, and then removes the selected emoji', async () => {
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const click = async (name: string) => {
      [...document.querySelectorAll<HTMLButtonElement>('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name)!.click();
      await fixture.whenStable();
    };
    await click('Remove wave'); expect(remove).not.toHaveBeenCalled();
    await click('Cancel'); expect(remove).not.toHaveBeenCalled();
    await click('Remove wave'); await click('Confirm remove');
    expect(remove).toHaveBeenCalledExactlyOnceWith(id, 'community:1');
    expect(root.textContent).toContain('Emoji removed.');
  });
  it('ignores a delayed image selection after the community changes', async () => {
    let finish!: (value: unknown) => void;
    pick.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === 'Add emoji')!.click(); await fixture.whenStable();
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent?.trim() === 'Choose image')!.click();
    scope.set(null);
    finish({kind: 'selected', previewDataUrl: 'data:image/png;base64,aWNvbg==', displayName: 'secret.png'});
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it('renders the shared management table and discards popup changes when cancelled', async () => {
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect([...root.querySelectorAll('table[aria-labelledby="community-emojis-title"] th')].map(th => th.textContent?.trim())).toEqual(['Emoji', 'Name', 'Actions']);
    expect(root.textContent).not.toContain('Add images and animations for everyone');
    expect(root.querySelector('form')).toBeNull();
    const open = async () => { root.querySelector<HTMLButtonElement>('header button[aria-label="Add emoji"]')!.click(); await fixture.whenStable(); };
    await open();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    const name = dialog.querySelector<HTMLInputElement>('#management-emoji-name')!;
    name.value='draft'; name.dispatchEvent(new Event('input',{bubbles:true})); await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Cancel')!.click(); await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false); expect(upload).not.toHaveBeenCalled();
    await open();
    expect(document.querySelector<HTMLInputElement>('#management-emoji-name')!.value).toBe('');
  });

  it('shows upload errors inside the popup and closes it only after a successful retry', async () => {
    pick.mockResolvedValueOnce({kind:'selected',previewDataUrl:'data:image/png;base64,aWNvbg==',displayName:'wave.png'});
    upload.mockRejectedValueOnce(new Error('Upload denied'));
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    fixture.nativeElement.querySelector('header button[aria-label="Add emoji"]').click(); await fixture.whenStable();
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    [...dialog().querySelectorAll('button')].find(button => button.textContent?.trim() === 'Choose image')!.click(); await fixture.whenStable();
    dialog().querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await fixture.whenStable();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Upload denied');
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    let finish!: () => void;
    upload.mockImplementationOnce(() => new Promise<void>(resolve => {finish=resolve;}));
    dialog().querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await fixture.whenStable();
    expect([...dialog().querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Cancel')!.disabled).toBe(true);
    finish(); await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    await vi.waitFor(async () => { await fixture.whenStable(); expect(fixture.nativeElement.textContent).toContain('Emoji added.'); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('prefills rename, validates names, and cancels without changing the catalog', async () => {
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    fixture.nativeElement.querySelector('[aria-label="Rename wave"]').click(); await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const name = dialog.querySelector<HTMLInputElement>('#management-emoji-rename')!;
    const save = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(name.value).toBe('wave'); expect(save.disabled).toBe(true);
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    for (const value of ['bad name', 'a'.repeat(33), '']) {
      name.value=value; name.dispatchEvent(new Event('input',{bubbles:true})); await fixture.whenStable();
      expect(save.disabled).toBe(true);
    }
    name.value='New_Name'; name.dispatchEvent(new Event('input',{bubbles:true})); await fixture.whenStable();
    expect(save.disabled).toBe(false); expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Cancel')!.click(); await fixture.whenStable();
    expect(rename).not.toHaveBeenCalled(); expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(entries()).toEqual([{id, name:'wave'}]);
  });

  it('keeps rename errors inside the popup and blocks dismissal until save completes', async () => {
    rename.mockRejectedValueOnce(new Error('Permission denied'));
    const fixture = TestBed.createComponent(CommunityEmojisComponent); await fixture.whenStable();
    fixture.nativeElement.querySelector('[aria-label="Rename wave"]').click(); await fixture.whenStable();
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    const name = dialog().querySelector<HTMLInputElement>('#management-emoji-rename')!;
    name.value='New_Name'; name.dispatchEvent(new Event('input',{bubbles:true})); await fixture.whenStable();
    dialog().querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await fixture.whenStable();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Permission denied');
    expect(rename).toHaveBeenCalledWith(id,'New_Name','community:1');
    let finish!: () => void;
    rename.mockImplementationOnce(() => new Promise<void>(resolve => {finish=resolve;}));
    dialog().querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); await fixture.whenStable();
    expect([...dialog().querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === 'Cancel')!.disabled).toBe(true);
    finish();
    await vi.waitFor(async () => { await fixture.whenStable(); expect(fixture.nativeElement.textContent).toContain('Emoji renamed.'); });
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });
});
