import {ApplicationConfig, mergeApplicationConfig} from '@angular/core';
import {appConfig} from '@core/providers/app.config';
import {provideFixtureClient} from '@core/services/fixture-client';
import {provideFixtureAuthenticationClient} from '@core/services/authentication-client';

const fixtureConfig: ApplicationConfig = {
  providers: [provideFixtureClient(), ...provideFixtureAuthenticationClient()],
};
export const appFixtureConfig = mergeApplicationConfig(appConfig, fixtureConfig);
