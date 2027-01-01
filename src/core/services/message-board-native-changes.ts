import {inject, InjectionToken} from '@angular/core';
import {asyncScheduler, filter, Observable, Subject, throttleTime} from 'rxjs';
import {listenStandardLibrary} from './standard-library-events';
import {centralHost} from '@core/runtime/central-host.mjs';
import {reportError} from './report-error';

/** Native commit notifications arrive through the shared private host stream. */
export const MESSAGE_BOARD_NATIVE_CHANGES = new InjectionToken<Observable<void>>('MESSAGE_BOARD_NATIVE_CHANGES', {
  providedIn: 'root', factory: () => new Observable<void>(subscriber=>{
    let closed=false,stop:(()=>void)|undefined;
    void listenStandardLibrary('pulchra-message-board-changed',()=>subscriber.next()).then(value=>{if(closed)value();else stop=value;});
    return ()=>{closed=true;stop?.();};
  }),
});

/** Presence refreshes metadata without reloading boards, branding or calls. */
export const NATIVE_PRESENCE_CHANGES = new InjectionToken<Observable<void>>('NATIVE_PRESENCE_CHANGES', {
  providedIn: 'root', factory: () => new Observable<void>(subscriber => {
    let closed = false, stop: (() => void) | undefined;
    void listenStandardLibrary<{topics: number}>('pulchra-native-changed', event => {
      if (event.payload.topics & 32) subscriber.next();
    }).then(value => { if (closed) value(); else stop = value; });
    return () => { closed = true; stop?.(); };
  }),
});

/** Committed scopes from the shared host stream. A null hint requests a fresh snapshot. */
export const NATIVE_CATALOG_CHANGES = new InjectionToken<Observable<readonly string[] | null>>('NATIVE_CATALOG_CHANGES', {
  providedIn: 'root', factory: () => new Observable(subscriber => {
    const controller = new AbortController();
    void (async () => {
      for await (const scopes of centralHost().notification.scopeChanges({signal: controller.signal})) {
        subscriber.next(scopes);
      }
    })().catch(error => { if (!controller.signal.aborted) reportError(error, 'community-catalog:watch'); });
    return () => controller.abort();
  }),
});

/** A bulk settings sync may commit several changes before the next snapshot. */
export function communityCatalogChanges(community: () => string | undefined | null) {
  return inject(NATIVE_CATALOG_CHANGES).pipe(filter(scopes => {
    const id = community();
    return !!id && (scopes === null || scopes.includes(id));
  }), throttleTime(100, asyncScheduler, {leading: true, trailing: true}));
}

/** Startup readiness is separate from high-volume message commit notifications. */
export const MESSAGE_BOARD_READINESS_CHANGES = new InjectionToken<Observable<void>>('MESSAGE_BOARD_READINESS_CHANGES', {
  providedIn: 'root', factory: () => new Observable<void>(subscriber => {
    let closed = false, stop: (() => void) | undefined;
    void listenStandardLibrary<{topics: number}>('pulchra-native-changed', event => {
      if (event.payload.topics & 4) subscriber.next();
    }).then(value => { if (closed) value(); else stop = value; });
    return () => { closed = true; stop?.(); };
  }),
});

/** Calls have their own native source; community changes also invalidate access. */
export const NATIVE_CALL_CHANGES = new InjectionToken<Observable<void>>('NATIVE_CALL_CHANGES', {
  providedIn:'root',factory:()=>new Observable<void>(subscriber=>{
    let closed=false,stop:(()=>void)|undefined;
    void listenStandardLibrary<{topics:number}>('pulchra-native-changed',event=>{
      if(event.payload.topics & 10)subscriber.next();
    }).then(value=>{if(closed)value();else stop=value;});
    return ()=>{closed=true;stop?.();};
  }),
});

/** Synchronous renderer invalidation at local deletion boundaries. */
export const LOCAL_DELETION_CHANGES = new InjectionToken<Subject<void>>('LOCAL_DELETION_CHANGES', {
  providedIn: 'root', factory: () => new Subject<void>(),
});
