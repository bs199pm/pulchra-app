import { Observable, Subject } from 'rxjs';

export class OverlayRef<TResult = unknown> {
  private readonly closedSubject = new Subject<TResult | undefined>();
  private closed = false;
  private closeHandler?: (
    result: TResult | undefined,
    finishClose: () => void
  ) => void;

  readonly afterClosed: Observable<TResult | undefined> = this.closedSubject.asObservable();

  constructor(
    readonly id: string,
    private readonly closeOverlay: (result?: TResult) => void
  ) {}

  close(result?: TResult): void {
    if (this.closed) {
      return;
    }

    if (this.closeHandler) {
      this.closeHandler(result, () => this.closeOverlay(result));
      return;
    }

    this.closeOverlay(result);
  }

  setCloseHandler(
    handler: (
      result: TResult | undefined,
      finishClose: () => void
    ) => void
  ): void {
    this.closeHandler = handler;
  }

  finishClose(result?: TResult): void {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.closeHandler = undefined;
    this.closedSubject.next(result);
    this.closedSubject.complete();
  }
}
