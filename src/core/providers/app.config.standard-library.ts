import {ApplicationConfig, mergeApplicationConfig} from '@angular/core';
import {appConfig} from '@core/providers/app.config';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {UnavailableClient} from '@core/services/unavailable-client';
import {centralHost} from '@core/runtime/central-host.mjs';
import {provideSdkPrototypeClient} from '@core/services/sdk-prototype-client';
import {provideSdkAuthenticationClient} from '@core/services/authentication-client';
import {provideSdkOpaqueHandlePicker} from '@core/services/file-access/sdk-opaque-handle-picker';

class LocalAccountClient extends UnavailableClient {
  localAccountState(){return centralHost().account.session();}
}
const standardLibraryConfig: ApplicationConfig = {
  providers: [
    {provide:PULCHRA_APP_CLIENT,useClass:LocalAccountClient},
    ...provideSdkAuthenticationClient(),
    ...provideSdkPrototypeClient(),
    ...provideSdkOpaqueHandlePicker(),
  ],
};

/** The application has one production bootstrap, backed by the shared SDK. */
export const appStandardLibraryConfig = mergeApplicationConfig(appConfig, standardLibraryConfig);
