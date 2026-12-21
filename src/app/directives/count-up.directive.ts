import { Directive, ElementRef, Input, OnChanges, OnDestroy, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

/**
 * Shows a number counting up (or down) to its new value instead of jumping —
 * <span [appCountUp]="total"></span>. Non-numbers (e.g. '—') are shown as-is.
 * Respects the device's reduced-motion setting.
 */
@Directive({ selector: '[appCountUp]', standalone: true })
export class CountUpDirective implements OnChanges, OnDestroy {
  @Input('appCountUp') value: number | string | null | undefined;
  /** Animation length in ms. */
  @Input() countUpDuration = 900;

  private el = inject(ElementRef<HTMLElement>);
  private browser = isPlatformBrowser(inject(PLATFORM_ID));
  private shown = 0;
  private frame = 0;

  ngOnChanges(): void {
    const target = typeof this.value === 'number' ? this.value : Number.NaN;
    if (!Number.isFinite(target)) {
      cancelAnimationFrame(this.frame);
      this.el.nativeElement.textContent = this.value == null ? '' : String(this.value);
      return;
    }
    const reduce = this.browser && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!this.browser || reduce || target === this.shown) {
      this.render(target);
      return;
    }

    cancelAnimationFrame(this.frame);
    const from = this.shown;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / this.countUpDuration);
      const eased = 1 - Math.pow(1 - t, 3);
      this.render(t === 1 ? target : from + (target - from) * eased);
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  ngOnDestroy(): void {
    if (this.browser) cancelAnimationFrame(this.frame);
  }

  private render(n: number): void {
    this.shown = n;
    this.el.nativeElement.textContent = Math.round(n).toLocaleString('en-US');
  }
}
