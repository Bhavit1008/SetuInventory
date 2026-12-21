import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Product } from '../model/product';
import { DashboardItem } from '../model/dashboard-item';
import { godownLabel, matchesSubGodown, subGodownsFor, UNASSIGNED_SUB_GODOWN } from '../model/godowns';
import { ProductService } from '../services/product.service';
import { LayoutService } from '../services/layout.service';
import { AuthService } from '../services/auth.service';
import { ApprovalService } from '../services/approval.service';
import { Router } from '@angular/router';
import { CatalogueLookupService } from '../services/catalogue-lookup.service';
import { InventoryFilterStateService } from '../services/inventory-filter-state.service';
import { BrandLoaderComponent } from '../brand-loader/brand-loader.component';
import { CountUpDirective } from '../directives/count-up.directive';

interface StatCard {
  key: string | null;
  icon: 'cube' | 'layers' | 'truck' | 'bag' | 'trend';
  label: string;
  value: number | string;
  sub: string;
}

/** One bar of "Total Sqft by Marble". inMaster=false is the catch-all for slabs whose stone isn't a Marble Master trade name. */
interface MarbleSqftRow { marble: string; totalSqft: number; slabs: number; lots: number; share: number; inMaster: boolean; }

const NOT_IN_MASTER = 'Not in Marble Master';
interface MarbleBlockRow { marble: string; totalBlocks: number; lots: number; }
interface StatusBreakdownItem { key: string; label: string; color: string; count: number; percent: number; }
interface AlertItem { type: 'low' | 'warning' | 'info'; message: string; filterKey: string; }

const STATUS_META: Record<string, { label: string; color: string }> = {
  Available:  { label: 'Ready',      color: 'var(--success)' },
  Hold:       { label: 'Reserved',   color: 'var(--warning)' },
  Processing: { label: 'In Process', color: 'var(--info)' },
  Sold:       { label: 'Sold',       color: 'var(--danger)' },
  InTransit:  { label: 'In Transit', color: 'var(--accent)' },
};

@Component({
  selector: 'app-search-page',
  standalone: true,
  imports: [CommonModule, FormsModule, BrandLoaderComponent, CountUpDirective],
  templateUrl: './search-page.component.html',
  styleUrl: './search-page.component.css'
})
export class SearchPageComponent implements OnInit {
  /** One slim record per product (see DashboardItem) — the dashboard's figures are computed from these; it doesn't list products (see openInventory). */
  allProducts: DashboardItem[] = [];
  /** False until the first figures (cached or fresh) are in — the brand loader shows until then. */
  loaded = false;

  // ---------- dashboard stats ----------
  totalBlocksCount = 0;
  totalSlabsCount = 0;
  inTransitCount = 0;
  soldThisMonthCount = 0;
  avgRecovery: number | null = null;

  sqftByMarble: MarbleSqftRow[] = [];
  blocksByMarble: MarbleBlockRow[] = [];
  /** Totals for the Total Sqft by Marble panel, scoped to sqftLocation. */
  totalSlabSqftDisplay = 0;
  totalSlabPieces = 0;
  totalSlabLots = 0;
  totalBlockLots = 0;

  /** Location the Total Sqft by Marble panel is scoped to; '' = all locations. */
  sqftLocation = '';
  /** Sub-godown for the Total Sqft panel — only when sqftLocation is a split godown (Kishangarh). */
  sqftSubGodown = '';
  sqftView: 'chart' | 'table' = 'chart';
  /** Longest bar in the current view — every bar is drawn as a share of this. */
  sqftMax = 0;
  /** Bar under the pointer / keyboard focus, and where its tooltip sits. */
  sqftHover: MarbleSqftRow | null = null;
  sqftTipX = 0;
  sqftTipY = 0;

  slabStatusBreakdown: StatusBreakdownItem[] = [];
  /** Location the Slab Status Overview donut is scoped to; '' = all locations. */
  slabStatusLocation = '';
  slabStatusSubGodown = '';
  /** Number of slabs in the donut for the selected location. */
  slabStatusTotal = 0;
  blockStatusBreakdown: StatusBreakdownItem[] = [];

  inTransitItems: DashboardItem[] = [];
  recentSoldItems: DashboardItem[] = [];
  alerts: AlertItem[] = [];
  statCards: StatCard[] = [];

  goDownLocations = [
    { id: 1, label: "Kishangarh" },
    { id: 2, label: "Moradabad" },
    { id: 3, label: "Banswara" }
  ];

  get isAdmin(): boolean { return this.auth.isAdmin(); }

  /** Logged-in user's login name, for the avatar's tooltip. */
  get userName(): string { return this.auth.getCurrentUser() || ''; }

  /**
   * Two letters for the avatar: the first letters of the first two words of
   * the login name ("ravi.kumar", "Ravi Kumar" → RK), or its first two
   * letters when it's one word ("admin" → AD).
   */
  get userInitials(): string {
    const words = this.userName.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (!words.length) return '?';
    const initials = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
    return initials.toUpperCase();
  }
  pendingApprovalCount = 0;

  /** Trade Name (Marble Master) for anything created on/after the cutoff; the original Quality value for everything older — see CatalogueLookupService. */
  stoneType(p: DashboardItem): string {
    // stoneType only reads catalogueItemId and productQuality, which DashboardItem carries.
    return this.catalogueLookup.stoneType(p as unknown as Product);
  }

  openApprovals(): void {
    if (this.isAdmin) this.router.navigate(['/approvals']);
  }

  constructor(
    private productService: ProductService,
    public layout: LayoutService,
    private auth: AuthService,
    private approvalService: ApprovalService,
    private router: Router,
    private catalogueLookup: CatalogueLookupService,
    private inventoryFilterState: InventoryFilterStateService,
  ) {}

  ngOnInit(): void {
    this.approvalService.pendingCount.subscribe(count => {
      this.pendingApprovalCount = this.isAdmin ? count : 0;
    });

    // Marble Master must be in before stats are computed — Total Sqft by
    // Marble groups by its trade names (see buildSqftByMarble).
    const catalogue = this.catalogueLookup.ensureLoaded();

    // Show the figures from the last visit straight away, then swap in fresh
    // ones when they arrive — unless the fresh ones are already in.
    let fresh = false;
    const cached = this.productService.cachedDashboardItems();
    if (cached) catalogue.then(() => { if (!fresh) this.applyItems(cached); });

    Promise.all([this.productService.fetchDashboardItems(), catalogue])
      .then(([items]) => { fresh = true; this.applyItems(items); })
      .catch(err => console.error('Dashboard data failed to load', err));
  }

  private applyItems(items: DashboardItem[]): void {
    this.allProducts = items.filter(p => this.auth.canAccessLocation(p.godownLocation ?? ''));
    this.computeDashboardStats();
    this.loaded = true;
  }

  /**
   * Dashboard shortcuts (stat cards, "View all" links, alerts) open the
   * matching inventory page — the dashboard itself no longer lists products.
   * Hold and In Transit have no page of their own, so they open Slab
   * Inventory with its Status filter already applied; plain "slabs" opens it
   * unfiltered, so a filter left over from an earlier shortcut doesn't stick.
   */
  openInventory(key: string, event?: Event): void {
    event?.preventDefault();
    if (key === 'Block') { this.router.navigate(['/block-inventory']); return; }
    if (key === 'Sold')  { this.router.navigate(['/sold-inventory']); return; }

    const status = key === 'Hold' || key === 'InTransit' ? key : '';
    // Same key InventoryListComponent uses for Slab Inventory's saved filters ("category|statusFilter").
    this.inventoryFilterState.save('Slab|', {
      filterValues: { status },
      filterActive: !!status,
      sortField: 'none',
      sortDirection: 'asc',
      pageNumber: 0,
      quickSearch: '',
    });
    this.router.navigate(['/slab-inventory']);
  }

  // ---------- runtime dashboard calculations ----------
  private computeDashboardStats(): void {
    const blocks = this.allProducts.filter(p => p.category === 'Block');
    const slabs = this.allProducts.filter(p => p.category === 'Slab');

    this.totalBlocksCount = blocks.length;
    this.totalSlabsCount = slabs.length;
    this.inTransitCount = this.allProducts.filter(p => p.status === 'InTransit').length;

    const soldAll = this.allProducts.filter(p => p.status === 'Sold');
    this.soldThisMonthCount = soldAll.filter(p => this.isThisMonth(p.soldDate)).length;

    // Products don't record block tonnage, so there is nothing to compute
    // recovery from yet; the card shows a dash, as it always has.
    this.avgRecovery = null;

    this.refreshSqftByMarble();
    this.blocksByMarble = this.buildBlocksByMarble(blocks);
    this.totalBlockLots = new Set(blocks.map(p => p.productCode)).size;

    this.refreshSlabStatus();
    this.blockStatusBreakdown = this.buildStatusBreakdown(blocks);

    this.inTransitItems = this.allProducts.filter(p => p.status === 'InTransit').slice(0, 5);
    this.recentSoldItems = [...soldAll].slice(0, 5);

    this.alerts = this.buildAlerts(slabs);

    this.statCards = [
      { key: 'Block', icon: 'cube', label: 'Total Blocks', value: this.totalBlocksCount, sub: 'All Locations' },
      { key: 'Slab', icon: 'layers', label: 'Total Slabs', value: this.totalSlabsCount, sub: 'All Status' },
      { key: 'InTransit', icon: 'truck', label: 'In Transit', value: this.inTransitCount, sub: 'On The Way' },
      { key: 'Sold', icon: 'bag', label: 'Sold (This Month)', value: this.soldThisMonthCount, sub: 'Orders' },
      { key: null, icon: 'trend', label: 'Avg Recovery', value: this.avgRecovery ?? '—', sub: 'sqft/ton' },
    ];
  }

  /** Recomputes the Slab Status Overview donut for the selected location. */
  refreshSlabStatus(): void {
    const loc = this.slabStatusLocation.toLowerCase();
    if (!subGodownsFor(this.slabStatusLocation).length) this.slabStatusSubGodown = '';
    const slabs = this.allProducts.filter(p =>
      p.category === 'Slab' && (!loc || p.godownLocation?.toLowerCase() === loc) && matchesSubGodown(p, this.slabStatusSubGodown));
    this.slabStatusBreakdown = this.buildStatusBreakdown(slabs);
    this.slabStatusTotal = slabs.length;
  }

  // Sub-godown choices for each panel's location ([] hides the select).
  get sqftSubGodowns(): string[] { return subGodownsFor(this.sqftLocation); }
  get slabStatusSubGodowns(): string[] { return subGodownsFor(this.slabStatusLocation); }
  readonly unassignedSubGodown = UNASSIGNED_SUB_GODOWN;

  /** "Kishangarh · Showroom" for the panel captions; "Not assigned" for the unassigned filter. */
  placeLabel(location: string, sub: string): string {
    return godownLabel(location, sub === UNASSIGNED_SUB_GODOWN ? 'Not assigned' : sub);
  }

  // Keep rows in place when fresh figures replace cached ones, so they update smoothly instead of re-rendering.
  trackByLabel = (_: number, card: StatCard) => card.label;
  trackByMarble = (_: number, row: MarbleSqftRow) => row.marble;

  // ── Total Sqft by Marble ──────────────────────────────────────────────

  /** Location choices for the panel — every godown for an admin, only their own for a store manager. */
  get sqftLocationOptions(): string[] {
    const all = this.goDownLocations.map(g => g.label);
    if (this.isAdmin) return all;
    const mine = this.auth.getCurrentLocations().map(l => l.toLowerCase());
    return all.filter(l => mine.includes(l.toLowerCase()));
  }

  /** Recomputes the panel for the selected location — called on load and whenever the location changes. */
  refreshSqftByMarble(): void {
    const loc = this.sqftLocation.toLowerCase();
    if (!subGodownsFor(this.sqftLocation).length) this.sqftSubGodown = '';
    const stock = this.allProducts.filter(p => {
      if (p.category !== 'Slab') return false;
      // Same stock definition as Slab Inventory: sold / in-process / staged-for-sale slabs aren't stock.
      const status = p.status?.toLowerCase();
      if (status === 'sold' || status === 'process' || status === 'pendingsold') return false;
      return !loc || (p.godownLocation?.toLowerCase() === loc && matchesSubGodown(p, this.sqftSubGodown));
    });

    this.sqftByMarble = this.buildSqftByMarble(stock);
    this.sqftMax = Math.max(0, ...this.sqftByMarble.map(r => r.totalSqft));
    this.totalSlabSqftDisplay = this.sqftByMarble.reduce((s, r) => s + r.totalSqft, 0);
    this.totalSlabPieces = this.sqftByMarble.reduce((s, r) => s + r.slabs, 0);
    this.totalSlabLots = stock.length;
    this.sqftHover = null;
  }

  /** A slab's sqft, counted the same way Slab Inventory does: its grid pieces when it has any, otherwise its Overall Sqft. */
  private slabSqft(p: DashboardItem): number {
    if (p.piecesCount) return Number(p.piecesSqft) || 0;
    return Number(p.size) || 0;
  }

  /** Physical slabs in a lot — its Quantity (the "N pcs" Slab Inventory shows), falling back to the grid's piece count for older records. */
  private slabPieces(p: DashboardItem): number {
    return Number(p.quantity) || Number(p.gridQuantity) || p.piecesCount || 0;
  }

  /**
   * One row per Marble Master trade name — including ones with no stock, so
   * a new marble shows up (at 0) as soon as it's added there. Slabs whose
   * stone isn't a trade name (older records with only a Quality value that
   * doesn't match one) are grouped under NOT_IN_MASTER rather than dropped.
   */
  private buildSqftByMarble(slabs: DashboardItem[]): MarbleSqftRow[] {
    const map = new Map<string, { sqft: number; slabs: number; lots: number; inMaster: boolean }>();
    for (const name of this.catalogueLookup.allTradeNames()) map.set(name, { sqft: 0, slabs: 0, lots: 0, inMaster: true });

    for (const p of slabs) {
      const stone = this.stoneType(p).trim().toUpperCase();
      const key = map.get(stone)?.inMaster ? stone : NOT_IN_MASTER;
      if (!map.has(key)) map.set(key, { sqft: 0, slabs: 0, lots: 0, inMaster: false });
      const entry = map.get(key)!;
      entry.sqft += this.slabSqft(p);
      entry.slabs += this.slabPieces(p);
      entry.lots += 1;
    }

    const total = Array.from(map.values()).reduce((s, v) => s + v.sqft, 0);
    return Array.from(map.entries())
      .map(([marble, v]) => ({
        marble,
        totalSqft: Math.round(v.sqft),
        slabs: v.slabs,
        lots: v.lots,
        share: total ? v.sqft / total : 0,
        inMaster: v.inMaster,
      }))
      // Largest first; zero-stock marbles A–Z at the bottom; the catch-all last.
      .sort((a, b) => (+!a.inMaster - +!b.inMaster) || (b.totalSqft - a.totalSqft) || a.marble.localeCompare(b.marble));
  }

  /** Bar length as a % of the longest bar; a non-zero bar never renders thinner than a sliver, so it stays visible. */
  sqftBarWidth(row: MarbleSqftRow): number {
    if (!row.totalSqft || !this.sqftMax) return 0;
    return Math.max(0.6, (row.totalSqft / this.sqftMax) * 100);
  }

  showSqftTip(row: MarbleSqftRow, event: MouseEvent | FocusEvent): void {
    const panel = (event.currentTarget as HTMLElement).closest('.sqft-panel') as HTMLElement | null;
    if (!panel) return;
    const box = panel.getBoundingClientRect();
    if (event instanceof MouseEvent) {
      this.sqftTipX = event.clientX - box.left + 14;
      this.sqftTipY = event.clientY - box.top + 14;
    } else {
      const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
      this.sqftTipX = r.left - box.left + 140;
      this.sqftTipY = r.bottom - box.top + 6;
    }
    // Keep the tooltip inside the panel on the right-hand side.
    this.sqftTipX = Math.min(this.sqftTipX, box.width - 210);
    this.sqftHover = row;
  }

  hideSqftTip(): void {
    this.sqftHover = null;
  }

  private buildBlocksByMarble(blocks: DashboardItem[]): MarbleBlockRow[] {
    const map = new Map<string, { count: number; codes: Set<string> }>();
    for (const p of blocks) {
      const key = p.productQuality || 'Unspecified';
      if (!map.has(key)) map.set(key, { count: 0, codes: new Set() });
      const entry = map.get(key)!;
      entry.count += 1;
      entry.codes.add(p.productCode ?? '');
    }
    return Array.from(map.entries())
      .map(([marble, v]) => ({ marble, totalBlocks: v.count, lots: v.codes.size }))
      .sort((a, b) => b.totalBlocks - a.totalBlocks);
  }

  private buildStatusBreakdown(items: DashboardItem[]): StatusBreakdownItem[] {
    const total = items.length;
    const counts = new Map<string, number>();
    for (const p of items) {
      counts.set(p.status ?? '', (counts.get(p.status ?? '') || 0) + 1);
    }
    return Object.keys(STATUS_META)
      .filter(key => counts.has(key))
      .map(key => {
        const count = counts.get(key)!;
        return {
          key,
          label: STATUS_META[key].label,
          color: STATUS_META[key].color,
          count,
          percent: total > 0 ? Math.round((count / total) * 100) : 0
        };
      });
  }

  private buildAlerts(slabs: DashboardItem[]): AlertItem[] {
    const alerts: AlertItem[] = [];

    const lowStockSlabs = slabs.filter(p => p.status === 'Available' && (p.quantity ?? 0) <= 2);
    if (lowStockSlabs.length) {
      alerts.push({ type: 'low', message: `Low stock: ${lowStockSlabs.length} slab lot(s) at 2 or fewer pieces`, filterKey: 'Slab' });
    }

    const onHold = this.allProducts.filter(p => p.status === 'Hold');
    if (onHold.length) {
      alerts.push({ type: 'warning', message: `${onHold.length} item(s) on Hold awaiting decision`, filterKey: 'Hold' });
    }

    const inTransit = this.allProducts.filter(p => p.status === 'InTransit');
    if (inTransit.length) {
      alerts.push({ type: 'info', message: `${inTransit.length} shipment(s) currently in transit`, filterKey: 'InTransit' });
    }

    return alerts;
  }

  private isThisMonth(dateLike: any): boolean {
    if (!dateLike) return false;
    const d = new Date(dateLike);
    if (isNaN(d.getTime())) return false;
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }

  getDonutGradient(breakdown: StatusBreakdownItem[]): string {
    if (!breakdown.length) return 'var(--border)';
    let cumulative = 0;
    const stops: string[] = [];
    for (const b of breakdown) {
      const start = cumulative;
      cumulative += b.percent;
      stops.push(`${b.color} ${start}% ${cumulative}%`);
    }
    if (cumulative < 100) stops.push(`var(--border) ${cumulative}% 100%`);
    return `conic-gradient(${stops.join(', ')})`;
  }
}
