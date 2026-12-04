import {reportError} from '@core/services/report-error';
import {OverlayContainer} from '@angular/cdk/overlay';
import {AppOverlayContainer} from './app-overlay-container';
import {ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners} from '@angular/core';
import {provideRouter, RouteReuseStrategy} from '@angular/router';
import {BoardManagementReuseStrategy} from '@core/services/board-management-reuse-strategy';
import {provideSpartanHlm} from '@spartan-ng/helm/utils';

import {routes} from '../../app.routes';
import {provideUnavailableAuthenticationClient} from '@core/services/authentication-client';
import {provideUnavailableClient} from '@core/services/unavailable-client';
import {provideUnavailableOpaqueHandlePicker} from '@core/services/file-access/opaque-handle-picker';

export const appConfig: ApplicationConfig = {
  providers: [
    {provide: OverlayContainer, useClass: AppOverlayContainer},
    provideBrowserGlobalErrorListeners(),
    {provide:ErrorHandler,useValue:{handleError:(error:unknown)=>reportError(error,'angular_unhandled')}},
    provideSpartanHlm(),
    provideRouter(routes),
    {provide: RouteReuseStrategy, useClass: BoardManagementReuseStrategy},
    provideUnavailableClient(),
    ...provideUnavailableAuthenticationClient(),
    provideUnavailableOpaqueHandlePicker(),
  ],
};
