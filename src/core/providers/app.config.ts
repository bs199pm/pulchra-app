import {ActiveStories} from '@core/services/posts/active-stories';
import {reportError} from '@core/services/report-error';
import {OverlayContainer} from '@angular/cdk/overlay';
import {AppOverlayContainer} from './app-overlay-container';
import {ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners} from '@angular/core';
import {provideRouter, RouteReuseStrategy, withViewTransitions} from '@angular/router';
import {BoardManagementReuseStrategy} from '@core/services/board-management-reuse-strategy';
import {provideSpartanHlm} from '@spartan-ng/helm/utils';

import {routes} from '../../app.routes';
import {provideUnavailableAuthenticationClient} from '@core/services/authentication-client';
import {provideUnavailableClient} from '@core/services/unavailable-client';
import {provideUnavailableOpaqueHandlePicker} from '@core/services/file-access/opaque-handle-picker';

export const appConfig: ApplicationConfig = {
  providers: [
    ActiveStories,
    {provide: OverlayContainer, useClass: AppOverlayContainer},
    provideBrowserGlobalErrorListeners(),
    {provide:ErrorHandler,useValue:{handleError:(error:unknown)=>reportError(error,'angular_unhandled')}},
    provideSpartanHlm(),
    provideRouter(routes, withViewTransitions({
      skipInitialTransition: true,
      onViewTransitionCreated({transition, from, to}) {
        const before = from.firstChild?.routeConfig?.path;
        const after = to.firstChild?.routeConfig?.path;
        const profile = 'a/u/:userID';
        const settings = 'a/u/:username/settings';
        const editing = (before === profile && after === settings) || (before === settings && after === profile);
        if (!editing || !transition.types || matchMedia('(prefers-reduced-motion: reduce)').matches) {
          transition.skipTransition();
          return;
        }
        transition.types.add('profile-edit');
      },
    })),
    {provide: RouteReuseStrategy, useClass: BoardManagementReuseStrategy},
    provideUnavailableClient(),
    ...provideUnavailableAuthenticationClient(),
    provideUnavailableOpaqueHandlePicker(),
  ],
};
