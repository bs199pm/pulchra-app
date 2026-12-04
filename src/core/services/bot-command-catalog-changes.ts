import {InjectionToken} from '@angular/core';
import {streamCommandCatalog} from '../runtime/command-catalog.mjs';

export const BOT_COMMAND_CATALOG_CHANGES = new InjectionToken<typeof streamCommandCatalog>('BOT_COMMAND_CATALOG_CHANGES', {
  providedIn: 'root', factory: () => streamCommandCatalog,
});
