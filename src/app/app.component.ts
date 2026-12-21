import { CommonModule } from '@angular/common';
import { Component, OnInit, OnDestroy } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, RouterOutlet } from '@angular/router';
import { Router, NavigationEnd, NavigationStart, NavigationCancel, NavigationError } from '@angular/router';
import { LoadingService } from './services/loading.service';
import { subGodownsFor, subGodownSlug } from './model/godowns';
import { ToastService } from './services/toast.service';
import { LayoutService } from './services/layout.service';
import { AuthService } from './services/auth.service';
import { ApprovalService } from './services/approval.service';
import { PushNotificationService } from './services/push-notification.service';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterModule, FormsModule, ReactiveFormsModule, CommonModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements OnInit, OnDestroy {
  title = 'Inventory';
  toastColor: string = '#000000';
  loginError: string | null = null;
  showAlert = false;
  closing = false;
  isLoginPage = true;
  pendingApprovalCount = 0;
  directorySubmenuOpen = false;
  warehousesSubmenuOpen = false;

  private routerSub?: Subscription;

  /** Warehouses submenu: each godown, with its sub-godowns nested under it (see model/godowns.ts). */
  readonly warehouseMenu = ['Kishangarh', 'Banswara', 'Moradabad'].map(label => ({
    label,
    slug: label.toLowerCase(),
    subs: subGodownsFor(label).map(s => ({ label: s, slug: subGodownSlug(s) })),
  }));
  private loadingSub?: Subscription;
  private navSub?: Subscription;
  private navigating = false;
  private progressTimer?: ReturnType<typeof setTimeout>;
  /** Top progress line: shown when something has been loading for over 150 ms (so quick loads don't flicker it), and briefly 'done' as it finishes. */
  progressState: 'hidden' | 'running' | 'done' = 'hidden';

  constructor(
    private router: Router,
    private toastService: ToastService,
    public layout: LayoutService,
    public auth: AuthService,
    public approvalService: ApprovalService,
    private push: PushNotificationService,
    private loading: LoadingService,
  ) {}

  ngOnInit(): void {
    this.toastService.registerApp(this);

    // Route changes count as loading too, so the progress line covers them.
    this.navSub = this.router.events.subscribe(e => {
      if (e instanceof NavigationStart && !this.navigating) { this.navigating = true; this.loading.start(); }
      if ((e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) && this.navigating) {
        this.navigating = false; this.loading.stop();
      }
    });
    this.loadingSub = this.loading.active$.subscribe(active => this.updateProgress(active));

    this.approvalService.pendingCount.subscribe(() => {
      this.pendingApprovalCount = this.isAdmin ? this.approvalService.getPendingByType('delete').length : 0;
    });

    // Init push subscriptions once the user is authenticated
    const user = this.auth.getCurrentUser();
    const role = this.auth.getCurrentRole();
    if (user && role) {
      this.push.init(user, role);
    }

    this.routerSub = this.router.events
      .pipe(filter(e => e instanceof NavigationEnd))
      .subscribe((e: any) => {
        this.isLoginPage = e.urlAfterRedirects.startsWith('/login');

        if (e.urlAfterRedirects.startsWith('/architects')) {
          this.directorySubmenuOpen = true;
        }

        if (e.urlAfterRedirects.startsWith('/warehouse')) {
          this.warehousesSubmenuOpen = true;
        }

        // Force re-login if a session exists but no role is stored (pre-RBAC session)
        if (!e.urlAfterRedirects.startsWith('/login') &&
            localStorage.getItem('sessionId') &&
            !this.auth.getCurrentRole()) {
          this.logout();
          return;
        }

        // Init push when navigating away from login (post-login landing)
        if (e.urlAfterRedirects === '/search') {
          const u = this.auth.getCurrentUser();
          const r = this.auth.getCurrentRole();
          if (u && r) this.push.init(u, r);
        }
      });

    if (this.router.url !== '/') {
      this.isLoginPage = this.router.url.startsWith('/login');
    }
    this.directorySubmenuOpen = this.router.url.startsWith('/architects');
    this.warehousesSubmenuOpen = this.router.url.startsWith('/warehouse');

    // Same check for initial load
    if (localStorage.getItem('sessionId') && !this.auth.getCurrentRole()) {
      this.logout();
    }
  }

  private updateProgress(active: boolean): void {
    clearTimeout(this.progressTimer);
    if (active) {
      if (this.progressState === 'running') return;
      this.progressTimer = setTimeout(() => this.progressState = 'running', 150);
    } else if (this.progressState === 'running') {
      this.progressState = 'done';
      this.progressTimer = setTimeout(() => this.progressState = 'hidden', 400);
    } else {
      this.progressState = 'hidden';
    }
  }

  ngOnDestroy(): void {
    this.routerSub?.unsubscribe();
    this.navSub?.unsubscribe();
    this.loadingSub?.unsubscribe();
    clearTimeout(this.progressTimer);
  }

  get isAdmin(): boolean {
    return this.auth.isAdmin();
  }

  get canAccessCatalogue(): boolean {
    return this.auth.canAccessCatalogue();
  }

  get isDirectoryActive(): boolean {
    return this.router.url.startsWith('/architects');
  }

  get isWarehousesActive(): boolean {
    return this.router.url.startsWith('/warehouse');
  }

  get currentUser(): string {
    return this.auth.getCurrentUser() ?? '';
  }

  get currentRole(): string {
    const role = this.auth.getCurrentRole();
    return role === 'admin' ? 'Administrator' : role === 'store_manager' ? 'Store Manager' : '';
  }


  openApprovals(): void {
    this.router.navigate(['/approvals']);
    this.layout.closeNav();
  }

  toggleDirectorySubmenu(event: Event): void {
    event.preventDefault();
    this.directorySubmenuOpen = !this.directorySubmenuOpen;
  }

  toggleWarehousesSubmenu(event: Event): void {
    event.preventDefault();
    this.warehousesSubmenuOpen = !this.warehousesSubmenuOpen;
  }

  logout(): void {
    localStorage.removeItem('sessionId');
    this.auth.clearSession();
    this.router.navigate(['/login']);
  }

  triggerToast(message: string, color: string): void {
    this.loginError = message;
    this.closing = false;
    this.showAlert = true;
    this.toastColor = color;

    setTimeout(() => {
      this.closing = true;
      setTimeout(() => {
        this.showAlert = false;
        this.loginError = null;
        this.closing = false;
      }, 750);
    }, 6000);
  }
}
