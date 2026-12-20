import {TestBed} from '@angular/core/testing';
import type {ServerTrustPrompt, ServerTrustChoice} from '@core/interfaces/desktop';
import {ServerTrustDialog} from './server-trust-dialog';

it('waits for the shell to paint and requires a separate decision to reset server trust', async () => {
  const previous = Object.getOwnPropertyDescriptor(window, 'pulchraDesktop');
  let show!: (review:ServerTrustPrompt)=>Promise<ServerTrustChoice>;
  const stop = vi.fn();
  const register = vi.fn((receive:typeof show) => { show = receive; return stop; });
  Object.defineProperty(window, 'pulchraDesktop', {configurable:true, value:{onServerTrust:register}});
  const fixture = TestBed.createComponent(ServerTrustDialog);
  try {
    fixture.detectChanges();
    expect(register).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(register).toHaveBeenCalledOnce());
    const details = {address:'https://example.com', name:'Primary', fingerprint:'abcd'.repeat(16)};
    const review = async (kind:ServerTrustPrompt['kind'], button:string) => {
      const result = show({...details, kind, id:kind});
      fixture.detectChanges();
      await fixture.whenStable();
      const dialog = document.querySelector('hlm-dialog-content')!;
      expect(dialog.textContent).toContain(details.address);
      expect(dialog.textContent).toContain('ABCD ABCD');
      const action = Array.from(dialog.querySelectorAll('button')).find(item => item.textContent.trim() === button);
      action!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      return result;
    };
    expect(await review('first','Cancel')).toBe('cancel');
    expect(await review('identity','Reset trust?')).toBe('review-reset');
    expect(await review('reset','Cancel')).toBe('cancel');
    const pending = show({...details,kind:'changed',id:'warning',previous:'1234'.repeat(16)});
    fixture.detectChanges();
    await fixture.whenStable();
    const warning = document.querySelector('hlm-dialog-content')!;
    expect(warning.textContent).toContain('1234 1234');
    expect(warning.textContent).toContain('ABCD ABCD');
    expect(warning.querySelectorAll('button')).toHaveLength(1);
    fixture.destroy();
    expect(await pending).toBe('cancel');
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    fixture.destroy();
    if (previous) Object.defineProperty(window,'pulchraDesktop',previous);
    else delete window.pulchraDesktop;
  }
});
