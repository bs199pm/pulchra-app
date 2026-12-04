import {OverlayContainer} from '@angular/cdk/overlay';
import {Injectable} from '@angular/core';

/** Shared landmark for portalled tooltips, menus and dialogs in both frontend stacks. */
@Injectable()
export class AppOverlayContainer extends OverlayContainer {
  protected override _createContainer(): void {
    super._createContainer();
    this._containerElement?.setAttribute('role', 'region');
    this._containerElement?.setAttribute('aria-label', 'Popups');
  }
}
