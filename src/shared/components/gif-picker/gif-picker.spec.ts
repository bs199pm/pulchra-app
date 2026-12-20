import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {MessageComposer} from '../message-composer/message-composer.component';
import {GifDiscovery,GifPicker} from './gif-picker';

describe('GIF discovery',()=>{
  it('shows the picker only while the current server supports it',async()=>{
    const enabled=signal(false);
    TestBed.configureTestingModule({providers:[{provide:GifDiscovery,useValue:{enabled}}]});
    const fixture=TestBed.createComponent(MessageComposer);
    const button=()=>fixture.nativeElement.querySelector('[aria-label="Insert GIF"]');
    await fixture.whenStable();
    expect(button()).toBeNull();
    enabled.set(true);
    await fixture.whenStable();
    expect(button()).toBeTruthy();
    fixture.componentRef.setInput('value','hello');
    await fixture.whenStable();
    const changed=vi.fn();
    fixture.componentInstance.valueChange.subscribe(changed);
    fixture.componentInstance.insertMediaText('https://static1.klipy.com/cats/hello.gif',undefined,true);
    await fixture.whenStable();
    expect(changed).toHaveBeenCalledWith('hello https://static1.klipy.com/cats/hello.gif');
    enabled.set(false);
    await fixture.whenStable();
    expect(button()).toBeNull();
  });

  it('keeps the order, duplicates and direct URLs of trending and search results',async()=>{
    const url='https://static1.klipy.com/example.gif?token=a%2Fb&v=2&v=3';
    const preview='https://static2.klipy.com/example.gif?sig=ABC%2B123&size=xs';
    const cat={title:'Cat',slug:'cat',file:{xs:{gif:{url:preview}},md:{gif:{url}}}};
    const entries=Array.from({length:23},(_,i)=>({...cat,title:String(i)}));
    entries[1]=entries[0];
    entries[2]={...cat,file:{xs:{gif:{url:'https://example.org/other.gif'}},md:{gif:{url:'https://media.tenor.com/other.gif'}}}};
    const browse=vi.fn(async(operation:string)=>({enabled:true,delivery:{data:operation==='categories'
      ? {categories:[{category:'Cats'}]} : {data:entries}}}));
    TestBed.configureTestingModule({providers:[{provide:GifDiscovery,useValue:{browse}}]});
    const fixture=TestBed.createComponent(GifPicker);
    const selected=vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    fixture.detectChanges();
    const root=fixture.nativeElement as HTMLElement;
    expect(root.querySelector('input')!.placeholder).toBe('Search KLIPY');
    expect(root.textContent).toContain('Powered by KLIPY');
    const checkPage=async()=>{
      await vi.waitFor(()=>expect(fixture.componentInstance.results()).toHaveLength(entries.length));
      fixture.detectChanges();
      const buttons=Array.from(root.querySelectorAll<HTMLButtonElement>('.results button'));
      expect(buttons.map(button=>button.querySelector('img')?.alt)).toEqual(entries.map((entry,i)=>i===2?undefined:entry.title));
      expect(buttons[2].disabled).toBe(true);
      expect(buttons[0].querySelector('img')!.getAttribute('src')).toBe(preview);
      return buttons;
    };
    await checkPage();
    expect(browse).toHaveBeenCalledWith('trending','',expect.anything());
    root.querySelectorAll<HTMLButtonElement>('.categories button')[1].click();
    fixture.detectChanges();
    await vi.waitFor(()=>expect(browse).toHaveBeenCalledWith('search','Cats',expect.anything()));
    const buttons=await checkPage();
    buttons[0].click();
    expect(selected).toHaveBeenCalledWith(url);
  });
});
