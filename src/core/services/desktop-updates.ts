import metadata from '../../../package.json';
import {reportError} from '@core/services/report-error';
import {DestroyRef, Injectable, computed, inject, signal} from '@angular/core';
import type {DesktopUpdateState} from '@core/interfaces/desktop';

@Injectable({providedIn:'root'})
export class DesktopUpdates {
  private readonly api = globalThis.window?.pulchraDesktop?.updates;
  readonly canQuit = Boolean(globalThis.window?.pulchraDesktop?.window);
  readonly state = signal<DesktopUpdateState|null>(null);
  readonly required = computed(() => this.state()?.required === true);
  readonly opening = signal(false);
  readonly error = signal<string|null>(null);

  constructor() {
    const receive = (state:DesktopUpdateState) => {
      if (state.revision >= (this.state()?.revision ?? -1)) this.state.set(state);
    };
    const destroy = inject(DestroyRef);
    if (this.api) {
      destroy.onDestroy(this.api.onChange(receive));
      void this.api.state().then(receive).catch((caughtError) => {reportError(caughtError,'desktop-updates.ts:18');});
    } else if (globalThis.location?.hostname === '127.0.0.1' && globalThis.location.port !== '4200') {
      const controller = new AbortController();
      const refresh = async () => {
        try {
          const response = await fetch('https://api.github.com/repos/matthewMelang/pulchra-frontend/releases/latest', {signal:controller.signal});
          if (response.ok) {
            const release = await response.json() as {tag_name?:string};
            const latest=release.tag_name?.replace(/^v/,'');
            if (!latest || !/^\d+\.\d+\.\d+$/.test(latest)) return;
            const a=latest.split('.').map(Number),b=metadata.version.split('.').map(Number);
            const difference=a.map((value,index)=>value-b[index]).find(value=>value!==0)??0;
            receive({currentVersion:metadata.version,latestVersion:latest,required:difference>0,checking:false,revision:(this.state()?.revision??0)+1});
          }
        } catch (error) { if (!controller.signal.aborted) reportError(error,'browser-updates'); }
      };
      void refresh();
      const timer = setInterval(() => void refresh(), 5000);
      destroy.onDestroy(() => {clearInterval(timer);controller.abort();});
    }
  }

  async download() {
    if (this.opening()) return;
    this.opening.set(true); this.error.set(null);
    try {
      if (this.api) await this.api.download();
      else {
        const version = this.state()?.latestVersion;
        if (!this.required() || !version || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('No required update.');
        window.location.assign(`https://github.com/matthewMelang/pulchra-frontend/releases/download/v${version}/Pulchra-Desktop-${version}-Windows-x64-Setup.exe`);
      }
    }
    catch (caughtError) {reportError(caughtError,'desktop-updates.ts:25');this.error.set('The download could not be opened. Please try again.');}
    finally {this.opening.set(false);}
  }
  quit() {void globalThis.window?.pulchraDesktop?.window.close();}
}
