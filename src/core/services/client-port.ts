import {InjectionToken} from '@angular/core';
import {PulchraAppClient} from '@core/interfaces/app-api';

/** The sole presentation-facing application boundary. */
export const PULCHRA_APP_CLIENT = new InjectionToken<PulchraAppClient>('PULCHRA_APP_CLIENT');
