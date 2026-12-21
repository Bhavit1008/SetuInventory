import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';

/**
 * INVENTORY wordmark loader (the sidebar brand) — the letters ripple in turn while an orange line
 * sweeps under them.
 * Use <app-brand-loader caption="Loading dashboard…"></app-brand-loader>.
 */
@Component({
  selector: 'app-brand-loader',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="brand-loader" role="status" [attr.aria-label]="caption">
      <div class="word" aria-hidden="true">
        <span *ngFor="let ch of letters; let i = index" [style.animation-delay.ms]="i * 90">{{ ch }}</span>
      </div>
      <div class="track" aria-hidden="true"><span class="sweep"></span></div>
      <div class="tagline" aria-hidden="true">STONE | MARBLE</div>
      <div class="caption" *ngIf="caption">{{ caption }}</div>
    </div>
  `,
  styles: [`
    :host { display: flex; align-items: center; justify-content: center; }
    .brand-loader { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 32px; animation: fade-in .4s ease-out both; }
    .word { display: flex; gap: 2px; font-size: 34px; font-weight: 800; letter-spacing: 1px; line-height: 1; }
    .word span { display: inline-block; color: var(--text-primary, #1F2430); animation: ripple 1.6s ease-in-out infinite; }
    .track { position: relative; width: 190px; height: 3px; border-radius: 3px; background: var(--accent-soft, #FFEDE5); overflow: hidden; }
    .sweep { position: absolute; inset: 0 auto 0 0; width: 45%; border-radius: 3px; background: linear-gradient(90deg, transparent, #E35205, transparent); animation: sweep 1.3s ease-in-out infinite; }
    .tagline { font-size: 10px; font-weight: 600; letter-spacing: 3px; color: var(--text-secondary, #6B7280); }
    .caption { margin-top: 6px; font-size: 13px; color: var(--text-secondary, #6B7280); animation: breathe 1.6s ease-in-out infinite; }
    :host-context(.theme-dark) .sweep { background: linear-gradient(90deg, transparent, #F06A38, transparent); }

    @keyframes ripple {
      0%, 60%, 100% { transform: translateY(0); color: var(--text-primary, #1F2430); }
      30% { transform: translateY(-8px); color: #E35205; }
    }
    @keyframes sweep { 0% { transform: translateX(-110%); } 100% { transform: translateX(240%); } }
    @keyframes breathe { 0%, 100% { opacity: .55; } 50% { opacity: 1; } }
    @keyframes fade-in { from { opacity: 0; transform: scale(.96); } to { opacity: 1; transform: none; } }

    @media (prefers-reduced-motion: reduce) {
      .word span, .sweep, .caption, .brand-loader { animation: none; }
      .sweep { width: 100%; background: #E35205; opacity: .5; }
    }
  `],
})
export class BrandLoaderComponent {
  @Input() caption = '';
  readonly letters = 'INVENTORY'.split('');
}
