import { CommonModule } from '@angular/common';
import { Component, OnInit, OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom, Subscription } from 'rxjs';
import { Product } from '../model/product';
import { ProductService } from '../services/product.service';
import { ToastService } from '../services/toast.service';
import { LayoutService } from '../services/layout.service';
import { CatalogueLookupService } from '../services/catalogue-lookup.service';
import { subGodownsFor, subGodownSlug } from '../model/godowns';

/** URL segment and tab for products at a split godown that haven't been given a sub-godown yet. */
export const UNASSIGNED_SLUG = 'unassigned';

interface VarietyGroup {
  name: string;
  lots: number;
  swatchClass: string;
}

const LOCATION_BY_SLUG: Record<string, string> = {
  kishangarh: 'Kishangarh',
  banswara:   'Banswara',
  moradabad:  'Moradabad',
};

/**
 * Admin-only "Warehouses" page — shows Block/Slab inventory scoped to a
 * single godown, grouped by marble variety (color/quality). A "Lot" here is
 * one Slab-category product record (the unit that actually carries
 * finish/thickness/slab-count/sqft); raw Blocks only surface in the
 * "Total Blocks" stat since they haven't been cut into slabs yet.
 */
@Component({
  selector: 'app-warehouse',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './warehouse.component.html',
  styleUrl: './warehouse.component.css',
})
export class WarehouseComponent implements OnInit, OnDestroy {
  readonly warehouses = ['Kishangarh', 'Banswara', 'Moradabad'];

  /** Varieties to group lots by — every Trade Name in Marble Master (loaded in loadAll), so a newly added marble appears automatically. */
  materialOptions: string[] = [];

  /** Same Finish list as add-slab (slabs-management.component.ts finishesRange). */
  readonly finishOptions = [
    'Raw', 'Mirror Finish', 'Honed Finish', 'Hydro Finish', 'Epoxy Process',
    'Filling Process', 'Mirror Epoxy Finish', 'Sand Blast', 'Fire Flame', 'Leather Finish',
  ];

  /** Same Status list as add-slab (slabs-management.component.ts statusOption). */
  readonly statusOptions = ['Available', 'Hold', 'Sold'];

  isLoading = true;
  location = '';

  // ── Sub-godowns (only for a godown split into several, e.g. Kishangarh) ──
  /** This godown's sub-godowns; [] when it isn't split. */
  subGodowns: string[] = [];
  /** Sub-godown being viewed: '' = whole godown, a sub-godown name, or UNASSIGNED_SLUG. */
  selectedSub = '';
  readonly unassignedSlug = UNASSIGNED_SLUG;
  /** Everything at this godown, before the sub-godown filter — for the tab counts. */
  private locationProducts: Product[] = [];

  /** Lots ticked for "Move to sub godown" (ids; kept across varieties and pages). */
  selectedIds = new Set<string>();
  moveTarget = '';
  isMoving = false;

  private allProducts: Product[] = [];
  /** All products (Block + Slab) tagged to this godown. */
  godownProducts: Product[] = [];
  /** Slab-category products at this godown — these are the "lots". */
  lots: Product[] = [];

  varietyGroups: VarietyGroup[] = [];
  selectedVariety: string | null = null;

  searchTerm = '';
  sizeFilter = '';
  finishFilter = '';
  statusFilter = '';

  pageNumber = 0;
  pageSize = 10;

  private paramSub?: Subscription;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private productService: ProductService,
    private toast: ToastService,
    public layout: LayoutService,
    private catalogueLookup: CatalogueLookupService,
  ) {}

  ngOnInit(): void {
    // A single route (`/warehouse/:slug`) backs all three godowns, so the
    // component instance is reused across them — react to param changes
    // rather than relying on ngOnInit running again.
    this.paramSub = this.route.paramMap.subscribe(params => {
      const slug = (params.get('slug') || '').toLowerCase();
      const location = LOCATION_BY_SLUG[slug] || slug;
      const sameGodown = location === this.location && this.allProducts.length > 0;
      this.location = location;
      this.subGodowns = subGodownsFor(location);

      const subSlug = (params.get('sub') || '').toLowerCase();
      this.selectedSub = subSlug === UNASSIGNED_SLUG
        ? UNASSIGNED_SLUG
        : this.subGodowns.find(s => subGodownSlug(s) === subSlug) ?? '';

      this.resetFilters();
      // Switching between a godown's sub-godowns re-filters what's loaded; a different godown reloads.
      if (sameGodown) {
        this.computeDerived();
      } else {
        this.selectedVariety = null;
        this.selectedIds.clear();
        this.loadAll();
      }
    });
  }

  ngOnDestroy(): void {
    this.paramSub?.unsubscribe();
  }

  get warehouseSlug(): string {
    return this.location.toLowerCase();
  }

  switchWarehouse(slug: string): void {
    if (slug === this.warehouseSlug) return;
    this.router.navigate(['/warehouse', slug]);
  }

  goBack(): void {
    this.router.navigate(['/search']);
  }

  async loadAll(): Promise<void> {
    this.isLoading = true;
    try {
      const [res] = await Promise.all([
        firstValueFrom(this.productService.getProductsPage(null, 0, 5000)),
        this.catalogueLookup.ensureLoaded(),
      ]);
      this.materialOptions = this.catalogueLookup.allTradeNames();
      this.allProducts = res.content;
      this.computeDerived();
    } catch {
      this.toast.showError('Failed to load warehouse inventory.');
    } finally {
      this.isLoading = false;
    }
  }

  private computeDerived(): void {
    const loc = this.location.toLowerCase();
    this.locationProducts = this.allProducts.filter(p => (p.godownLocation || '').toLowerCase() === loc);
    this.godownProducts = this.locationProducts.filter(p => this.inSelectedSub(p));
    this.lots = this.godownProducts.filter(p => p.category?.toLowerCase() === 'slab');

    // Every Marble Master trade name, not derived from whatever happens to be
    // in this godown — so a variety with zero stock here still shows up, at
    // 0 lots, instead of disappearing.
    const palette = ['sw-1', 'sw-2', 'sw-3', 'sw-4', 'sw-5', 'sw-6', 'sw-7', 'sw-8'];
    this.varietyGroups = this.materialOptions.map((name, i) => ({
      name,
      lots: this.lots.filter(p => this.catalogueLookup.matchesTradeName(p, name)).length,
      swatchClass: palette[i % palette.length],
    }));

    if (!this.selectedVariety && this.varietyGroups.length) {
      this.selectedVariety = (this.varietyGroups.find(g => g.lots > 0) ?? this.varietyGroups[0]).name;
    }
  }

  // ── Sub-godown tabs ───────────────────────────────────────────────────────
  private inSelectedSub(p: Product): boolean {
    if (!this.subGodowns.length || !this.selectedSub) return true;
    if (this.selectedSub === UNASSIGNED_SLUG) return !this.subGodowns.includes(p.subGodown);
    return p.subGodown === this.selectedSub;
  }

  /** Products (blocks + slab lots) in a sub-godown tab; '' = the whole godown. */
  subCount(sub: string): number {
    if (!sub) return this.locationProducts.length;
    if (sub === UNASSIGNED_SLUG) return this.locationProducts.filter(p => !this.subGodowns.includes(p.subGodown)).length;
    return this.locationProducts.filter(p => p.subGodown === sub).length;
  }

  subSlug(sub: string): string {
    return sub === UNASSIGNED_SLUG ? UNASSIGNED_SLUG : subGodownSlug(sub);
  }

  openSub(sub: string): void {
    this.router.navigate(sub ? ['/warehouse', this.warehouseSlug, this.subSlug(sub)] : ['/warehouse', this.warehouseSlug]);
  }

  get selectedSubLabel(): string {
    return this.selectedSub === UNASSIGNED_SLUG ? 'Not assigned' : this.selectedSub;
  }

  // ── Move to sub-godown (bulk) ───────────────────────────────────────────────
  isSelected(p: Product): boolean { return this.selectedIds.has(p.id); }

  toggleSelected(p: Product, event: Event): void {
    event.stopPropagation();
    if (this.selectedIds.has(p.id)) this.selectedIds.delete(p.id); else this.selectedIds.add(p.id);
  }

  /** Whether every lot matching the current filters is ticked. */
  get allFilteredSelected(): boolean {
    return this.filteredLots.length > 0 && this.filteredLots.every(p => this.selectedIds.has(p.id));
  }

  toggleAllFiltered(): void {
    const all = this.allFilteredSelected;
    for (const p of this.filteredLots) {
      if (all) this.selectedIds.delete(p.id); else this.selectedIds.add(p.id);
    }
  }

  clearSelection(): void { this.selectedIds.clear(); }

  async moveSelected(): Promise<void> {
    if (!this.selectedIds.size || this.isMoving) return;
    if (!this.moveTarget) { this.toast.showError('Choose a sub godown to move to.'); return; }
    const target = this.moveTarget === UNASSIGNED_SLUG ? '' : this.moveTarget;

    this.isMoving = true;
    const ids = Array.from(this.selectedIds);
    try {
      const res = await firstValueFrom(this.productService.moveToSubGodown(ids, target));
      const skipped = new Set(res.skipped ?? []);
      for (const p of this.allProducts) {
        if (this.selectedIds.has(p.id) && !skipped.has(p.slabNumber || p.productCode)) p.subGodown = target;
      }
      const where = target || 'Not assigned';
      this.toast.showSuccess(`Moved ${res.moved} lot${res.moved === 1 ? '' : 's'} to ${where}` +
        (skipped.size ? ` — ${skipped.size} skipped (not at ${this.location})` : '') + '.');
      this.selectedIds.clear();
      this.moveTarget = '';
      this.computeDerived();
    } catch {
      this.toast.showError('Could not move the selected lots. Please try again.');
    } finally {
      this.isMoving = false;
    }
  }

  /** Case/whitespace-insensitive equality — productQuality on older records is inconsistently cased (e.g. "banswara white" vs "Banswara White"). */
  private matches(value: string | undefined, target: string): boolean {
    return (value || '').trim().toLowerCase() === target.trim().toLowerCase();
  }

  // ── Top-level stats (whole godown) ─────────────────────────────────────────
  get totalBlocks(): number {
    return this.godownProducts.filter(p => p.category?.toLowerCase() === 'block').length;
  }

  get totalSlabs(): number {
    return this.lots.reduce((s, p) => s + this.lotSlabCount(p), 0);
  }

  get totalSqft(): number {
    return this.lots.reduce((s, p) => s + this.productSqft(p), 0);
  }

  get inTransitCount(): number {
    return this.godownProducts.filter(p => p.status?.toLowerCase() === 'intransit').length;
  }

  get availableSqft(): number {
    return this.lots
      .filter(p => p.status?.toLowerCase() === 'available')
      .reduce((s, p) => s + this.productSqft(p), 0);
  }

  // ── Selected-variety detail ─────────────────────────────────────────────────
  get varietyLots(): Product[] {
    if (!this.selectedVariety) return [];
    return this.lots.filter(p => this.catalogueLookup.matchesTradeName(p, this.selectedVariety!));
  }

  get varietyTotalSlabs(): number {
    return this.varietyLots.reduce((s, p) => s + this.lotSlabCount(p), 0);
  }

  get varietyTotalSqft(): number {
    return this.varietyLots.reduce((s, p) => s + this.productSqft(p), 0);
  }

  get sizeOptions(): string[] {
    return Array.from(new Set(this.varietyLots.map(p => this.lotSize(p)))).sort();
  }

  get hasActiveFilter(): boolean {
    return !!(this.searchTerm || this.sizeFilter || this.finishFilter || this.statusFilter);
  }

  get filteredLots(): Product[] {
    const term = this.searchTerm.trim().toLowerCase();
    return this.varietyLots.filter(p => {
      if (this.sizeFilter && this.lotSize(p) !== this.sizeFilter) return false;
      if (this.finishFilter && !this.matches(p.productFinished, this.finishFilter)) return false;
      if (this.statusFilter && !this.matches(p.status, this.statusFilter)) return false;
      if (term) {
        const lotNo = this.lotNumber(p).toLowerCase();
        const blockNo = this.blockNumber(p).toLowerCase();
        if (!lotNo.includes(term) && !blockNo.includes(term)) return false;
      }
      return true;
    });
  }

  get filteredTotalSlabs(): number {
    return this.filteredLots.reduce((s, p) => s + this.lotSlabCount(p), 0);
  }

  get filteredTotalSqft(): number {
    return this.filteredLots.reduce((s, p) => s + this.productSqft(p), 0);
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredLots.length / this.pageSize));
  }

  get pagedLots(): Product[] {
    const start = this.pageNumber * this.pageSize;
    return this.filteredLots.slice(start, start + this.pageSize);
  }

  get pageRangeEnd(): number {
    return Math.min(this.pageNumber * this.pageSize + this.pageSize, this.filteredLots.length);
  }

  selectVariety(name: string): void {
    this.selectedVariety = name;
    this.resetFilters();
  }

  onFilterChange(): void {
    this.pageNumber = 0;
  }

  resetFilters(): void {
    this.searchTerm = '';
    this.sizeFilter = '';
    this.finishFilter = '';
    this.statusFilter = '';
    this.pageNumber = 0;
  }

  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages) return;
    this.pageNumber = page;
  }

  prevPage(): void { this.goToPage(this.pageNumber - 1); }
  nextPage(): void { this.goToPage(this.pageNumber + 1); }

  // ── Per-lot helpers ──────────────────────────────────────────────────────────
  lotNumber(p: Product): string {
    return p.slabNumber || p.productCode || '—';
  }

  blockNumber(p: Product): string {
    return p.sourceBlock?.blockCode || p.productCode || '—';
  }

  lotSize(p: Product): string {
    return `${p.productLength || '—'} x ${p.productWidth || '—'}`;
  }

  lotSlabCount(p: Product): number {
    return Number(p.quantity) || Number(p.gridQuantity) || 0;
  }

  productSqft(p: Product): number {
    if (p.pieces?.length) return p.pieces.reduce((s, pc) => s + (Number(pc.recheckedTotalArea) || Number(pc.totalArea) || 0), 0);
    return Number(p.sqft) || Number(p.size) || 0;
  }

  getStatusClass(status: string): string {
    switch (status?.toLowerCase()) {
      case 'available':  return 'status-available';
      case 'sold':       return 'status-sold';
      case 'hold':       return 'status-hold';
      case 'process':    return 'status-process';
      case 'intransit':  return 'status-intransit';
      default:           return 'status-default';
    }
  }

  viewProduct(product: Product): void {
    this.router.navigate(['/view-product'], { state: { product }, queryParams: { id: product.id } });
  }
}
