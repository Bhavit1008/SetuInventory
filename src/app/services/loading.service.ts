import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

/**
 * Counts work in flight across the app (HTTP calls, route changes, fetch()
 * calls wrapped in track()) so the top progress line can show whenever
 * anything is loading.
 */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  private count = 0;
  readonly active$ = new BehaviorSubject<boolean>(false);

  start(): void {
    this.count++;
    if (this.count === 1) this.active$.next(true);
  }

  stop(): void {
    this.count = Math.max(0, this.count - 1);
    if (this.count === 0) this.active$.next(false);
  }

  /** Shows the progress line until the promise settles. */
  track<T>(promise: Promise<T>): Promise<T> {
    this.start();
    return promise.finally(() => this.stop());
  }
}
