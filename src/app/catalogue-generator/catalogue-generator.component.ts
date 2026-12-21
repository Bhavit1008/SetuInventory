import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import { Product } from '../model/product';
import { SlabPieces } from '../model/slab-pieces';
import { ProductService } from '../services/product.service';
import { ToastService } from '../services/toast.service';
import { LayoutService } from '../services/layout.service';
import { AuthService } from '../services/auth.service';
import { CatalogueLookupService } from '../services/catalogue-lookup.service';
import { SavedCatalogueService, SavedCatalogue } from '../services/saved-catalogue.service';
import { COLLECTION_OPTIONS } from '../model/catalogue-options';
import { cloudinaryResize, PDF_PHOTO_TRANSFORM, THUMB_TRANSFORM } from '../utils/cloudinary';
import { godownLabel, matchesSubGodown, subGodownsFor, UNASSIGNED_SUB_GODOWN } from '../model/godowns';

/** One selectable slab in the generator, plus its piece-level selection state (only meaningful when hasPieces) and its catalogue-only quoted rate. */
interface SlabSelection {
  product: Product;
  checked: boolean;
  hasPieces: boolean;
  /** 'full' includes every piece/the whole quantity; 'partial' only the pieces flagged true in pieceChecks. */
  mode: 'full' | 'partial';
  pieceChecks: boolean[];
  /** Catalogue-only quoted rate (₹/sqft) — never saved back onto the product; falls back to its real sellingCost when unset. */
  yourRate: number | null;
  /** Catalogue-only note for this slab, printed with it in the PDF — never saved back onto the product. */
  note: string;
}

type LayoutFormat = 'premium' | 'standard' | 'quick' | 'pricelist';

type InfoKey =
  | 'slabImage' | 'stoneName' | 'slabNumber' | 'materialType' | 'collection'
  | 'lotQuality' | 'thickness' | 'size' | 'totalSqft' | 'rate'
  | 'location' | 'blockNumber' | 'finish' | 'remarks' | 'origin'
  | 'slabCount' | 'note';

interface InfoOption { key: InfoKey; label: string; checked: boolean; }

type CompanyKey = 'logo' | 'contact' | 'showrooms' | 'website' | 'salesperson' | 'terms' | 'validity';
interface CompanyOption { key: CompanyKey; label: string; checked: boolean; }

interface FilterState {
  material: string;
  collection: string;
  location: string;
  /** Only used when location is a split godown (Kishangarh). */
  subGodown: string;
  thickness: string;
  slabNumber: string;
}

function defaultFilters(): FilterState {
  return { material: '', collection: '', location: '', subGodown: '', thickness: '', slabNumber: '' };
}

const INFO_LABELS: Record<InfoKey, string> = {
  slabImage: 'Image', stoneName: 'Stone Name', slabNumber: 'Slab Number', materialType: 'Material Type',
  collection: 'Collection', lotQuality: 'Lot Quality', thickness: 'Thickness', size: 'Size',
  totalSqft: 'Total Sqft', rate: 'Rate (Rs/sqft)', location: 'Location', blockNumber: 'Block Number',
  finish: 'Finish / Polish', remarks: 'Remarks', origin: 'Origin',
  slabCount: 'No. of Slabs', note: 'Note',
};

/** Shorter label used only in the Quick layout's tight two-up rows. */
const QUICK_LABEL_OVERRIDES: Partial<Record<InfoKey, string>> = { stoneName: 'Stone', slabCount: 'Slabs' };

type IconShape = 'layers' | 'mountain' | 'cube' | 'size' | 'grid' | 'rupee' | 'pin' | 'tag' | 'note' | 'dot' | 'phone' | 'globe';

/** Which little icon prints next to each field's label row in the catalogue PDF. */
const FIELD_ICONS: Partial<Record<InfoKey, IconShape>> = {
  slabNumber: 'tag',
  collection: 'layers',
  stoneName: 'mountain',
  materialType: 'cube',
  lotQuality: 'tag',
  thickness: 'layers',
  size: 'size',
  totalSqft: 'grid',
  rate: 'rupee',
  location: 'pin',
  blockNumber: 'tag',
  finish: 'dot',
  remarks: 'note',
  origin: 'pin',
  slabCount: 'layers',
  note: 'note',
};

/**
 * Horizontal nudge, in mm, for "MARBLE & HANDICRAFTS" and the catalogue
 * title only. Negative moves them left of the page centre; everything else
 * in the header stays on the true page centre with the SETU wordmark.
 */
const HEADER_SHIFT_X = -10;

/** Standard layout: every slab photo is this exact size, with this exact gutter before the details, on every page (mm). */
const STD_PHOTO_W = 74;
const STD_PHOTO_GUTTER = 10;

/**
 * Longest edge, in px, a slab photo is re-encoded to before being embedded.
 * The largest frame one is ever drawn in is ~74mm wide (~440px at print
 * resolution), so this leaves plenty of headroom while stopping
 * multi-megapixel camera originals from bloating a bulk catalogue.
 */
const PHOTO_MAX_EDGE = 900;

/** How many slab photos to fetch at once — enough to keep the pipe busy without firing 80 requests simultaneously. */
const PHOTO_FETCH_CONCURRENCY = 6;

/** Fixed field set + order baked into each layout's own template (see drawQuickCard/drawStandardCard/drawPremiumCard) — independent of the "Select Information to Show" checklist, which only still applies to the Price List table. */
const STANDARD_FIELDS: InfoKey[] = ['collection', 'stoneName', 'materialType', 'thickness', 'size', 'totalSqft', 'slabCount', 'rate', 'note'];
const PREMIUM_FIELDS: InfoKey[] = ['collection', 'stoneName', 'materialType', 'thickness', 'size', 'totalSqft', 'slabCount', 'rate', 'finish', 'origin', 'note'];

/** SETU brand palette, used throughout the generated PDF. */
const BRAND = {
  orange: [227, 82, 5] as [number, number, number],
  dark: [42, 38, 35] as [number, number, number],
  muted: [110, 100, 92] as [number, number, number],
  /** Field + contact icons are charcoal line-art, not orange — only the SETU wordmark and the title underline are orange. */
  icon: [72, 66, 60] as [number, number, number],
  /** The page itself is plain white; cream is used only behind the field labels. */
  pageBg: [255, 255, 255] as [number, number, number],
  labelBg: [250, 236, 224] as [number, number, number],
  hairline: [222, 205, 190] as [number, number, number],
};

/**
 * Builds a priced, branded PDF catalogue from a hand-picked set of in-stock
 * slabs for a specific customer — filter by material/collection/location/
 * price/thickness/quality, quote a per-slab rate (catalogue-only, never
 * saved to the product), choose a layout + which details/company info to
 * print, and save the whole configuration as a draft to resume later.
 */
@Component({
  selector: 'app-catalogue-generator',
  standalone: true,
  imports: [CommonModule, FormsModule, NgxSkeletonLoaderModule],
  templateUrl: './catalogue-generator.component.html',
  styleUrl: './catalogue-generator.component.css',
})
export class CatalogueGeneratorComponent implements OnInit {
  isLoading = true;
  isGenerating = false;
  isSavingDraft = false;

  customerName = '';
  catalogueName = '';
  currentSavedId: string | null = null;
  currentStatus: 'draft' | 'final' = 'draft';

  /**
   * Every slab ever fetched into this session, keyed by id — selections and
   * quoted rates live here so they survive paging back and forth, even
   * though only one server page's worth of slabs is ever loaded at a time
   * (see loadSlabs / currentPageRows).
   */
  private selectionById = new Map<string, SlabSelection>();

  /**
   * Photo URL -> downscaled JPEG data URL, kept for the session. The preview
   * rebuilds the whole PDF on every settings change, so without this an
   * 80-slab catalogue would refetch and re-encode 80 photos each time.
   */
  private photoCache = new Map<string, string>();
  /** The literal rows returned for the current server page — see loadSlabs(). */
  currentPageRows: SlabSelection[] = [];

  goDownLocations = [
    { id: 1, label: 'Kishangarh' },
    { id: 2, label: 'Moradabad' },
    { id: 3, label: 'Banswara' },
  ];

  /** Trade Names from Marble Master — populated once catalogueLookup has loaded (see loadSlabs); the "Material" filter matches against this (via stoneType()), not the generic stone-family list. */
  materialOptions: string[] = [];
  readonly collectionOptionsList = COLLECTION_OPTIONS.map(o => o.label);

  filters: FilterState = defaultFilters();
  appliedFilters: FilterState = defaultFilters();

  pageNumber = 0;
  pageSize = 20;
  totalElements = 0;
  private totalPagesFromServer = 1;

  layoutFormat: LayoutFormat = 'standard';

  infoFields: InfoOption[] = [
    { key: 'slabImage',   label: 'Slab Image',    checked: true },
    { key: 'collection',  label: 'Collection',     checked: true },
    { key: 'stoneName',   label: 'Stone Name',     checked: true },
    { key: 'materialType',label: 'Material Type',  checked: true },
    { key: 'thickness',   label: 'Thickness',      checked: true },
    { key: 'size',        label: 'Size',           checked: true },
    { key: 'totalSqft',   label: 'Total Sqft',     checked: true },
    { key: 'rate',        label: 'Rate (₹/sqft)',  checked: true },
    { key: 'slabNumber',  label: 'Slab Number',    checked: true },
    { key: 'lotQuality',  label: 'Lot Quality',    checked: true },
    { key: 'location',    label: 'Location',       checked: false },
    { key: 'blockNumber', label: 'Block Number',   checked: false },
    { key: 'finish',      label: 'Finish / Polish',checked: false },
    { key: 'remarks',     label: 'Remarks',        checked: false },
    { key: 'origin',      label: 'Origin',         checked: false },
    { key: 'slabCount',   label: 'No. of Slabs',   checked: true },
    { key: 'note',        label: 'Note',           checked: true },
  ];

  companyFields: CompanyOption[] = [
    { key: 'logo',        label: 'SETU Logo & Company Name', checked: true },
    { key: 'contact',     label: 'Contact Number',            checked: true },
    { key: 'showrooms',   label: 'Showroom Locations',        checked: true },
    { key: 'website',     label: 'Website',                    checked: false },
    { key: 'salesperson', label: 'Salesperson Name & Contact', checked: false },
    { key: 'terms',       label: 'Terms & Conditions',         checked: false },
    { key: 'validity',    label: 'Catalogue Date & Validity',  checked: true },
  ];

  salespersonName = '';
  salespersonContact = '';

  validityDays = '7';
  readonly validityOptions = [
    { value: '7',  label: 'Valid for 7 Days' },
    { value: '15', label: 'Valid for 15 Days' },
    { value: '30', label: 'Valid for 30 Days' },
  ];

  /** Free-text note/description printed in the generated catalogue — not per-slab, just one note for the whole thing. */
  catalogueNote = '';

  /** The slab currently open in the piece-selection popup — null when no popup is showing. */
  activeDetail: SlabSelection | null = null;

  // ── Saved Catalogues ───────────────────────────────────────────────────
  showSavedList = false;
  isLoadingSaved = false;
  savedCatalogues: SavedCatalogue[] = [];

  // ── Preview state ───────────────────────────────────────────────────
  showPreview = false;
  isRefreshingPreview = false;
  previewUrl: SafeResourceUrl | null = null;
  private previewDoc: any = null;
  private previewBlobUrl: string | null = null;
  private previewSelected: SlabSelection[] = [];
  private previewRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private productService: ProductService,
    private toast: ToastService,
    public layout: LayoutService,
    private auth: AuthService,
    private router: Router,
    private sanitizer: DomSanitizer,
    private catalogueLookup: CatalogueLookupService,
    private savedCatalogueService: SavedCatalogueService,
  ) {}

  ngOnInit(): void {
    this.loadSlabs(0);
  }

  /** Fetches one 20-slab page straight from the backend (newest first) — never the whole inventory at once. */
  async loadSlabs(page: number): Promise<void> {
    this.isLoading = true;
    await this.catalogueLookup.ensureLoaded();
    if (!this.materialOptions.length) this.materialOptions = this.catalogueLookup.allTradeNames();
    try {
      const res = await firstValueFrom(this.productService.getProductsPage('Slab', page, this.pageSize));
      this.totalElements = res.totalElements;
      this.totalPagesFromServer = Math.max(1, res.totalPages);
      this.pageNumber = page;

      const rows = res.content
        .filter(p => {
          const status = p.status?.toLowerCase();
          return status !== 'process' && status !== 'sold' && status !== 'pendingsold';
        })
        .filter(p => this.auth.canAccessLocation(p.godownLocation));

      this.currentPageRows = rows.map(product => this.getOrCreateSelection(product));
    } catch {
      this.toast.showError('Failed to load available slabs.');
    } finally {
      this.isLoading = false;
    }
  }

  /** Reuses the existing SlabSelection (keeping checked/yourRate/pieceChecks) if this product was already loaded before, so selections survive paging back and forth. */
  private getOrCreateSelection(product: Product): SlabSelection {
    const existing = this.selectionById.get(product.id);
    if (existing) {
      existing.product = product;
      return existing;
    }
    const fresh: SlabSelection = {
      product,
      checked: false,
      hasPieces: !!product.pieces?.length,
      mode: 'full',
      pieceChecks: (product.pieces || []).map(() => true),
      yourRate: null,
      note: '',
    };
    this.selectionById.set(product.id, fresh);
    return fresh;
  }

  // ── Role / location scoping ─────────────────────────────────────────────

  get isAdmin(): boolean {
    return this.auth.isAdmin();
  }

  /** Sub-godowns of the selected location — [] hides the Sub Godown filter. */
  get filterSubGodowns(): string[] {
    return subGodownsFor(this.filters.location);
  }

  readonly unassignedSubGodown = UNASSIGNED_SUB_GODOWN;

  /** A sub-godown only means something for its own godown — clear it when the location changes. */
  onLocationFilterChange(): void {
    this.filters.subGodown = '';
  }

  get locationOptions() {
    if (this.isAdmin) return this.goDownLocations;
    const mine = this.auth.getCurrentLocations().map(l => l.toLowerCase());
    return this.goDownLocations.filter(g => mine.includes(g.label.toLowerCase()));
  }

  // ── Derived filter option lists (what's actually present in stock) ─────

  /** Reflects only what's been paged through so far — not the whole inventory, since that's never fully loaded. */
  get thicknessOptions(): string[] {
    const values = Array.from(this.selectionById.values()).map(s => String(s.product.productThickness || '')).filter(Boolean);
    return Array.from(new Set(values)).sort((a, b) => Number(a) - Number(b));
  }

  // ── Filtering ──────────────────────────────────────────────────────────
  // Any filter (Material/Collection/Location/Thickness/Slab Number) triggers
  // one full-inventory fetch, matched against every active filter at once —
  // so "Apply Filters" always shows the complete matching set, paginated
  // over that full set, rather than only narrowing whatever one 20-row
  // server page happened to already be loaded (which used to make counts
  // look arbitrary — 1 match on page 1, 10 on page 2, depending on which raw
  // page each match happened to land on). With no filters active, browsing
  // reverts to normal paged server fetches (see loadSlabs) — the whole
  // inventory is still never loaded just to browse without a filter.

  /** Non-null while any filter is applied — holds every matching slab across the whole inventory, paginated client-side (see pageItems/goToPage). */
  searchResults: SlabSelection[] | null = null;
  isSearching = false;

  private hasAnyFilter(f: FilterState): boolean {
    return !!(f.material || f.collection || f.location || f.subGodown || f.thickness || f.slabNumber.trim());
  }

  async applyFilters(): Promise<void> {
    this.appliedFilters = { ...this.filters };
    if (this.hasAnyFilter(this.appliedFilters)) {
      await this.runFilteredSearch();
    } else {
      this.searchResults = null;
      if (this.pageNumber !== 0) await this.loadSlabs(0);
    }
  }

  async resetFilters(): Promise<void> {
    this.filters = defaultFilters();
    this.appliedFilters = defaultFilters();
    this.searchResults = null;
    if (this.pageNumber !== 0) await this.loadSlabs(0);
  }

  /** Fetches the whole inventory once and narrows it by every active filter at once — the one fetch all of "Apply Filters" is built on. */
  private async runFilteredSearch(): Promise<void> {
    this.isSearching = true;
    this.pageNumber = 0;
    try {
      const res = await firstValueFrom(this.productService.getProductsPage('Slab', 0, 5000));
      const query = this.appliedFilters.slabNumber.trim().toLowerCase();
      const rows = res.content
        .filter(p => {
          const status = p.status?.toLowerCase();
          return status !== 'process' && status !== 'sold' && status !== 'pendingsold';
        })
        .filter(p => this.auth.canAccessLocation(p.godownLocation))
        .filter(p => !query || (p.slabNumber || p.productCode || '').toLowerCase().includes(query));
      this.searchResults = rows
        .map(product => this.getOrCreateSelection(product))
        .filter(sel => this.matchesOtherFilters(sel));
      this.totalElements = this.searchResults.length;
    } catch {
      this.toast.showError('Search failed.');
      this.searchResults = [];
      this.totalElements = 0;
    } finally {
      this.isSearching = false;
    }
  }

  private matchesOtherFilters(sel: SlabSelection): boolean {
    const f = this.appliedFilters;
    const p = sel.product;
    if (f.material && this.catalogueLookup.stoneType(p) !== f.material) return false;
    if (f.collection && this.catalogueLookup.collectionName(p) !== f.collection) return false;
    if (f.location && p.godownLocation?.toLowerCase() !== f.location.toLowerCase()) return false;
    if (f.location && !matchesSubGodown(p, f.subGodown)) return false;
    if (f.thickness && String(p.productThickness || '') !== f.thickness) return false;
    return true;
  }

  /** The current page's rows — sliced client-side out of searchResults while any filter is active, or straight from the current server page otherwise. */
  get pageItems(): SlabSelection[] {
    if (this.searchResults !== null) {
      const start = this.pageNumber * this.pageSize;
      return this.searchResults.slice(start, start + this.pageSize);
    }
    return this.currentPageRows;
  }

  get isSearchMode(): boolean {
    return this.searchResults !== null;
  }

  get totalPages(): number {
    if (this.searchResults !== null) {
      return Math.max(1, Math.ceil(this.searchResults.length / this.pageSize));
    }
    return this.totalPagesFromServer;
  }

  /** Paginates client-side over searchResults while a filter is active (no network call); fetches the server page otherwise. */
  goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages || page === this.pageNumber) return;
    if (this.searchResults !== null) {
      this.pageNumber = page;
      return;
    }
    if (this.isLoading) return;
    this.loadSlabs(page);
  }

  prevPage(): void { this.goToPage(this.pageNumber - 1); }
  nextPage(): void { this.goToPage(this.pageNumber + 1); }

  // ── Selection + pricing ─────────────────────────────────────────────────

  toggleSlab(sel: SlabSelection): void {
    sel.checked = !sel.checked;
  }

  /** Every slab selected so far, across every page visited this session — not just the current page. */
  get selectedSelections(): SlabSelection[] {
    return Array.from(this.selectionById.values()).filter(s => s.checked);
  }

  get selectedCount(): number {
    return this.selectedSelections.length;
  }

  get allPageSelected(): boolean {
    return this.pageItems.length > 0 && this.pageItems.every(s => s.checked);
  }

  toggleSelectAllOnPage(): void {
    const next = !this.allPageSelected;
    this.pageItems.forEach(s => s.checked = next);
  }

  clearSelection(): void {
    this.selectionById.forEach(s => s.checked = false);
  }

  currentRate(p: Product): number {
    return Number(p.sellingCost) || 0;
  }

  /** The rate this catalogue will actually quote: the typed "Your Rate" when set, the product's own sellingCost otherwise. */
  rateFor(sel: SlabSelection): number {
    return sel.yourRate ?? this.currentRate(sel.product);
  }


  /** Quantity + sqft actually included for a slab, given its full/partial piece selection. */
  pieceSummary(sel: SlabSelection): { qty: number; sqft: number } {
    const p = sel.product;
    if (!sel.hasPieces) {
      return { qty: p.quantity || 0, sqft: Number(p.size) || Number(p.sqft) || 0 };
    }
    const pieces = sel.mode === 'full'
      ? p.pieces
      : p.pieces.filter((_, i) => sel.pieceChecks[i]);
    const sqft = pieces.reduce((s, pc) => s + (Number(pc.recheckedTotalArea) || Number(pc.totalArea) || 0), 0);
    return { qty: pieces.length, sqft };
  }

  get totalSqftSelected(): number {
    return this.selectedSelections.reduce((s, sel) => s + this.pieceSummary(sel).sqft, 0);
  }

  // ── Piece-level selection popup ──────────────────────────────────────────

  openDetails(sel: SlabSelection): void {
    if (!sel.hasPieces) return;
    this.activeDetail = sel;
  }

  closeDetails(): void {
    this.activeDetail = null;
  }

  setMode(sel: SlabSelection, mode: 'full' | 'partial'): void {
    sel.mode = mode;
    if (mode === 'full') sel.pieceChecks = sel.pieceChecks.map(() => true);
  }

  togglePiece(sel: SlabSelection, index: number): void {
    sel.pieceChecks[index] = !sel.pieceChecks[index];
  }

  selectAllPieces(sel: SlabSelection): void {
    sel.pieceChecks = sel.pieceChecks.map(() => true);
  }

  clearAllPieces(sel: SlabSelection): void {
    sel.pieceChecks = sel.pieceChecks.map(() => false);
  }

  checkedPieceCount(sel: SlabSelection): number {
    return sel.pieceChecks.filter(Boolean).length;
  }

  // ── Display helpers ───────────────────────────────────────────────────

  slabCode(p: Product): string {
    return p.slabNumber || p.productCode || '—';
  }

  stoneType(p: Product): string {
    return this.catalogueLookup.stoneType(p);
  }

  rowThumb(p: Product): string {
    if (p.favoriteImageUrl) return p.favoriteImageUrl;
    const withImg = p.pieces?.find(pc => pc.imageUrl || pc.imageBase64);
    if (withImg) return withImg.imageUrl || withImg.imageBase64;
    if (p.imageUrls?.length) return p.imageUrls[0];
    return p.imageUrl || '';
  }

  /** The table's 30px thumbnail — a small CDN rendition rather than the full original. */
  tableThumb(p: Product): string {
    return cloudinaryResize(this.rowThumb(p), THUMB_TRANSFORM);
  }

  goBack(): void {
    this.router.navigate(['/search']);
  }

  // ── Info / Company field toggles ─────────────────────────────────────────

  isInfoOn(key: InfoKey): boolean {
    return !!this.infoFields.find(f => f.key === key)?.checked;
  }

  /** Toggles one of the per-column header checkboxes in the slab table — see isInfoOn(). */
  toggleInfoByKey(key: InfoKey): void {
    const field = this.infoFields.find(f => f.key === key);
    if (field) field.checked = !field.checked;
  }

  /** "Material Type" column value — the linked Marble Master entry's stone family, when there is one. */
  materialTypeFor(p: Product): string {
    return this.catalogueLookup.stoneFamily(p) || '—';
  }

  /** "Collection" column value — the linked Marble Master entry's collection, when there is one. */
  collectionFor(p: Product): string {
    return this.catalogueLookup.collectionName(p) || '—';
  }

  isCompanyOn(key: CompanyKey): boolean {
    return !!this.companyFields.find(f => f.key === key)?.checked;
  }

  toggleCompany(field: CompanyOption): void {
    field.checked = !field.checked;
    this.schedulePreviewRefresh();
  }

  setLayout(format: LayoutFormat): void {
    this.layoutFormat = format;
    this.schedulePreviewRefresh();
  }

  // ── Saved Catalogues ───────────────────────────────────────────────────

  async openSavedList(): Promise<void> {
    this.showSavedList = true;
    this.isLoadingSaved = true;
    try {
      this.savedCatalogues = await firstValueFrom(this.savedCatalogueService.getAll());
      this.savedCatalogues.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } catch {
      this.toast.showError('Failed to load saved catalogues.');
    } finally {
      this.isLoadingSaved = false;
    }
  }

  closeSavedList(): void {
    this.showSavedList = false;
  }

  async loadSavedCatalogue(c: SavedCatalogue): Promise<void> {
    this.currentSavedId = c.id || null;
    this.currentStatus = c.status === 'final' ? 'final' : 'draft';
    this.customerName = c.customerName || '';
    this.catalogueName = c.catalogueName || '';

    this.filters = {
      material: c.material || '',
      collection: c.collection || '',
      location: c.location || '',
      subGodown: '',
      thickness: c.thickness || '',
      slabNumber: '',
    };
    this.appliedFilters = { ...this.filters };
    this.searchResults = null;

    this.layoutFormat = (c.layoutFormat as LayoutFormat) || 'standard';
    if (c.infoFields) this.infoFields.forEach(f => f.checked = c.infoFields!.includes(f.key));
    if (c.companyFields) this.companyFields.forEach(f => f.checked = c.companyFields!.includes(f.key));
    this.validityDays = c.validity || '7';
    this.salespersonName = c.salespersonName || '';
    this.salespersonContact = c.salespersonContact || '';
    this.catalogueNote = c.catalogueNote || '';

    // Clear whatever was selected before, then fetch (individually, since
    // these may be scattered across pages never browsed this session) any
    // referenced slab not already loaded, so the saved selection/rates are
    // correct in the summaries even though only one page is ever shown at once.
    this.selectionById.forEach(sel => { sel.checked = false; sel.yourRate = null; sel.note = ''; });

    const ids = c.selectedSlabIds || [];
    await Promise.all(ids.map(async id => {
      if (this.selectionById.has(id)) return;
      try {
        const product = await firstValueFrom(this.productService.getProduct(id));
        this.getOrCreateSelection(product);
      } catch {
        // The slab may have been deleted since this catalogue was saved — just skip it.
      }
    }));

    const rateMap = c.customRates || {};
    const noteMap = c.customNotes || {};
    const idSet = new Set(ids);
    this.selectionById.forEach((sel, id) => {
      if (!idSet.has(id)) return;
      sel.checked = true;
      sel.yourRate = rateMap[id] ?? null;
      sel.note = noteMap[id] ?? '';
    });

    await this.loadSlabs(0);
    this.showSavedList = false;
    this.toast.showSuccess('Catalogue loaded.');
  }

  async deleteSavedCatalogue(c: SavedCatalogue, event: Event): Promise<void> {
    event.stopPropagation();
    if (!c.id) return;
    try {
      await firstValueFrom(this.savedCatalogueService.delete(c.id));
      this.savedCatalogues = this.savedCatalogues.filter(x => x.id !== c.id);
      this.toast.showSuccess('Deleted.');
    } catch {
      this.toast.showError('Failed to delete.');
    }
  }

  newCatalogue(): void {
    this.currentSavedId = null;
    this.currentStatus = 'draft';
    this.customerName = '';
    this.catalogueName = '';
    this.filters = defaultFilters();
    this.appliedFilters = defaultFilters();
    this.searchResults = null;
    this.selectionById.forEach(sel => { sel.checked = false; sel.yourRate = null; sel.note = ''; });
    this.catalogueNote = '';
    this.salespersonName = '';
    this.salespersonContact = '';
    this.showSavedList = false;
    if (this.pageNumber !== 0) this.loadSlabs(0);
  }

  private customRatesMap(): Record<string, number> {
    const map: Record<string, number> = {};
    this.selectedSelections.forEach(sel => { if (sel.yourRate != null) map[sel.product.id] = sel.yourRate; });
    return map;
  }

  private customNotesMap(): Record<string, string> {
    const map: Record<string, string> = {};
    this.selectedSelections.forEach(sel => { if (sel.note.trim()) map[sel.product.id] = sel.note.trim(); });
    return map;
  }

  async saveDraft(): Promise<void> {
    if (this.isSavingDraft) return;
    if (!this.catalogueName.trim()) {
      this.toast.showError('Enter a Catalogue Name before saving.');
      return;
    }
    this.isSavingDraft = true;
    try {
      const payload: SavedCatalogue = {
        id: this.currentSavedId || undefined,
        customerName: this.customerName,
        catalogueName: this.catalogueName,
        status: 'draft',
        material: this.appliedFilters.material,
        collection: this.appliedFilters.collection,
        location: this.appliedFilters.location,
        thickness: this.appliedFilters.thickness,
        selectedSlabIds: this.selectedSelections.map(s => s.product.id),
        customRates: this.customRatesMap(),
        customNotes: this.customNotesMap(),
        layoutFormat: this.layoutFormat,
        infoFields: this.infoFields.filter(f => f.checked).map(f => f.key),
        companyFields: this.companyFields.filter(f => f.checked).map(f => f.key),
        validity: this.validityDays,
        salespersonName: this.salespersonName,
        salespersonContact: this.salespersonContact,
        catalogueNote: this.catalogueNote,
      };
      const saved = await firstValueFrom(this.savedCatalogueService.save(payload));
      this.currentSavedId = saved.id || this.currentSavedId;
      this.toast.showSuccess('Draft saved.');
    } catch {
      this.toast.showError('Failed to save draft.');
    } finally {
      this.isSavingDraft = false;
    }
  }

  // ── PDF generation ────────────────────────────────────────────────────

  private checkedInfoKeys(): InfoKey[] {
    return this.infoFields.filter(f => f.checked && f.key !== 'slabImage').map(f => f.key);
  }

  private infoValue(sel: SlabSelection, key: InfoKey): string | null {
    const p = sel.product;
    switch (key) {
      case 'stoneName':    return this.stoneType(p);
      case 'slabNumber':   return this.slabCode(p);
      case 'materialType': return this.catalogueLookup.stoneFamily(p) || '—';
      case 'collection':   return this.catalogueLookup.collectionName(p) || '—';
      case 'lotQuality':   return p.productQuality || '—';
      case 'thickness':    return p.productThickness ? `${p.productThickness} mm` : '—';
      case 'size':         return (p.productLength || p.productWidth) ? `${p.productLength || '—'} x ${p.productWidth || '—'} in` : '—';
      case 'totalSqft':    return this.pieceSummary(sel).sqft.toFixed(2);
      case 'rate':         return `Rs. ${this.rateFor(sel).toFixed(2)}`;
      case 'location':     return godownLabel(p.godownLocation, p.subGodown) || '—';
      case 'blockNumber':  return p.productCode || '—';
      case 'finish':       return p.productFinished || '—';
      case 'remarks':      return p.description || '—';
      case 'origin':       return p.origin || '—';
      case 'slabCount':    return String(this.pieceSummary(sel).qty);
      // null (not '—') when blank, so a slab with no note simply has no Note row.
      case 'note':         return sel.note.trim() || null;
      default:              return null;
    }
  }

  /**
   * Fetches each selected slab's photo, downscaled and keyed by product id.
   *
   * What keeps this usable in bulk: photos are requested from Cloudinary
   * already resized to a 900px JPEG (PDF_PHOTO_TRANSFORM), so each download
   * is ~100KB instead of a multi-MB original — that was the bulk of the wait.
   * They're cached by URL for the session, so the debounced preview refresh
   * (which rebuilds the whole document on every settings change) doesn't
   * refetch anything after the first pass. Fetches run a few at a time
   * rather than all at once. And downscalePhoto still caps anything that
   * didn't come through Cloudinary.
   */
  private async loadImageMap(selections: SlabSelection[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const jobs: { id: string; url: string }[] = [];
    selections.forEach(sel => {
      const url = this.rowThumb(sel.product);
      if (url) jobs.push({ id: sel.product.id, url });
    });

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < jobs.length) {
        const job = jobs[next++];
        try {
          let photo = this.photoCache.get(job.url);
          if (!photo) {
            photo = await this.downscalePhoto(await this.fetchPhoto(job.url));
            this.photoCache.set(job.url, photo);
          }
          map.set(job.id, photo);
        } catch {
          // Skip this slab's image — the catalogue still proceeds without it.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PHOTO_FETCH_CONCURRENCY, jobs.length) }, worker));
    return map;
  }

  /**
   * Downloads a photo as a data URL, asking Cloudinary for the small PDF
   * rendition first. If that request fails (e.g. the account restricts
   * on-the-fly transformations) it falls back to the original URL, so a
   * photo is never lost just because the resize wasn't available.
   */
  private async fetchPhoto(url: string): Promise<string> {
    if (url.startsWith('data:')) return url;
    const resized = cloudinaryResize(url, PDF_PHOTO_TRANSFORM);
    try {
      return await firstValueFrom(this.productService.downloadImage(resized));
    } catch (err) {
      if (resized === url) throw err;
      return await firstValueFrom(this.productService.downloadImage(url));
    }
  }

  /**
   * Re-encodes a photo so its longest edge is at most PHOTO_MAX_EDGE.
   * Originals come off a phone camera at several megapixels, but the biggest
   * frame they're ever drawn in is ~74mm wide — roughly 440px at print
   * resolution — so embedding them untouched made an 80-slab PDF huge and
   * very slow to build, for detail that can't be seen anyway.
   */
  private downscalePhoto(dataUrl: string): Promise<string> {
    if (typeof document === 'undefined') return Promise.resolve(dataUrl);
    return new Promise<string>(resolve => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(img.width, img.height));
        if (scale === 1 && dataUrl.startsWith('data:image/jpeg')) {
          resolve(dataUrl);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  private dataUrlFormat(dataUrl: string): string {
    return (dataUrl.match(/^data:image\/(\w+);/)?.[1] || 'JPEG').toUpperCase();
  }

  private filenameFor(): string {
    const safeName = (this.catalogueName || 'Catalogue').replace(/[^a-z0-9]+/gi, '_');
    return `${safeName}_${Date.now()}.pdf`;
  }

  /** Tints the whole current page with the brand's cream background — called for every new page, not just the first. */
  private paintPageBackground(doc: any, pageWidth: number, pageHeight: number): void {
    doc.setFillColor(...BRAND.pageBg);
    doc.rect(0, 0, pageWidth, pageHeight, 'F');
  }

  private addPage(doc: any, pageWidth: number, pageHeight: number): void {
    doc.addPage();
    this.paintPageBackground(doc, pageWidth, pageHeight);
  }

  /** Cheap manual letter-spacing for a small-caps title line — jsPDF's core fonts have no text-tracking option. */
  private spaced(s: string): string {
    return s.split('').join(' ');
  }

  /**
   * Shrinks the current font until `text` fits `maxW` on a single line (down
   * to `minSize`). Everything in a card sits on fixed rows, so a value or
   * slab code long enough to wrap would spill over whatever is below it —
   * fitting it instead keeps every cell on its own line. Call after
   * setFont(), since the measurement depends on the active face.
   */
  private fitFontSize(doc: any, text: string, maxW: number, startSize: number, minSize = 6): number {
    let size = startSize;
    doc.setFontSize(size);
    while (size > minSize && doc.getTextWidth(text) > maxW) {
      size -= 0.25;
      doc.setFontSize(size);
    }
    return size;
  }

  private drawHeader(doc: any, pageWidth: number, margin: number): number {
    let y = margin + 8;
    // Two centre axes: SETU, the tagline, the contact row, the title underline
    // and the detail lines (prepared-for / salesperson / date / terms / note)
    // sit on the true page centre; only "MARBLE & HANDICRAFTS" and the
    // catalogue title are nudged left by HEADER_SHIFT_X.
    const pageCenterX = pageWidth / 2;
    const centerX = pageCenterX + HEADER_SHIFT_X;

    if (this.isCompanyOn('logo')) {
      doc.setFont('times', 'bold');
      doc.setFontSize(34);
      doc.setTextColor(...BRAND.orange);
      doc.text('SETU', pageCenterX, y, { align: 'center' });
      y += 8;

      doc.setFont('times', 'normal');
      doc.setFontSize(13);
      doc.setTextColor(...BRAND.dark);
      doc.text(this.spaced('MARBLE & HANDICRAFTS'), centerX, y, { align: 'center' });
      y += 7;

      doc.setFont('times', 'italic');
      doc.setFontSize(10);
      doc.setTextColor(...BRAND.muted);
      const tagline = 'A legacy of trust, carved in stone.';
      const taglineWidth = doc.getTextWidth(tagline);
      doc.text(tagline, pageCenterX, y, { align: 'center' });
      doc.setDrawColor(...BRAND.hairline);
      doc.line(pageCenterX - taglineWidth / 2 - 16, y - 1.3, pageCenterX - taglineWidth / 2 - 3, y - 1.3);
      doc.line(pageCenterX + taglineWidth / 2 + 3, y - 1.3, pageCenterX + taglineWidth / 2 + 16, y - 1.3);
      y += 9;
    }

    const contactItems: { icon: IconShape; text: string }[] = [];
    if (this.isCompanyOn('contact')) contactItems.push({ icon: 'phone', text: '+91-9222222637' });
    if (this.isCompanyOn('showrooms')) contactItems.push({ icon: 'pin', text: 'Showrooms: Banswara | Kishangarh | Moradabad' });
    if (this.isCompanyOn('website')) contactItems.push({ icon: 'globe', text: 'www.setumarble.com' });
    if (contactItems.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const iconSize = 4;
      const iconGap = 2;
      const sepText = '      |      ';
      const sepWidth = doc.getTextWidth(sepText);
      const segWidths = contactItems.map(item => iconSize + iconGap + doc.getTextWidth(item.text));
      const totalWidth = segWidths.reduce((a, b) => a + b, 0) + sepWidth * (contactItems.length - 1);

      let x = pageCenterX - totalWidth / 2;
      contactItems.forEach((item, i) => {
        this.drawFieldIcon(doc, item.icon, x + iconSize / 2, y - 1.5, iconSize);
        doc.setTextColor(...BRAND.dark);
        doc.text(item.text, x + iconSize + iconGap, y);
        x += segWidths[i];
        if (i < contactItems.length - 1) {
          doc.setTextColor(...BRAND.hairline);
          doc.text(sepText, x, y);
          x += sepWidth;
        }
      });
      y += 9;
    }

    doc.setFont('times', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(...BRAND.dark);
    doc.text(this.spaced((this.catalogueName || 'Product Catalogue').toUpperCase()), centerX, y, { align: 'center' });
    y += 3.5;

    // Underline is centred on the SETU wordmark's axis (the true page
    // centre), not on the nudged axis the title above it sits on.
    doc.setDrawColor(...BRAND.orange);
    doc.setLineWidth(0.9);
    doc.line(pageCenterX - 15, y, pageCenterX + 15, y);
    doc.setLineWidth(0.2);
    y += 8;

    // From here down the lines stay on the true page centre, not the nudged one.
    if (this.customerName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...BRAND.muted);
      doc.text(`Prepared for: ${this.customerName}`, pageCenterX, y, { align: 'center' });
      y += 6;
    }

    doc.setTextColor(...BRAND.dark);
    if (this.isCompanyOn('salesperson')) {
      const parts = [this.salespersonName.trim(), this.salespersonContact.trim()].filter(Boolean);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text(`Salesperson: ${parts.length ? parts.join(' — ') : '—'}`, pageCenterX, y, { align: 'center' });
      y += 4.5;
    }

    if (this.isCompanyOn('validity')) {
      doc.setFontSize(8);
      const validUntil = new Date(Date.now() + Number(this.validityDays || 7) * 86400000).toLocaleDateString();
      doc.text(`Date: ${new Date().toLocaleDateString()}    Valid until: ${validUntil}`, pageCenterX, y, { align: 'center' });
      y += 4.5;
    }

    if (this.isCompanyOn('terms')) {
      doc.setFontSize(7);
      doc.text('Prices are indicative and subject to confirmation at the time of booking.', pageCenterX, y, { align: 'center' });
      y += 4;
    }

    if (this.catalogueNote.trim()) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const lines = doc.splitTextToSize(this.catalogueNote.trim(), pageWidth - margin * 2);
      doc.text(lines, pageCenterX, y, { align: 'center' });
      y += lines.length * 4.5 + 2;
    }

    y += 2;
    doc.setDrawColor(...BRAND.hairline);
    doc.line(margin, y, pageWidth - margin, y);
    return y + 8;
  }

  /** Small charcoal line-icon drawn next to a field's label row — not pixel-identical to a real icon set, just evocative of what the field means. */
  private drawFieldIcon(doc: any, shape: IconShape | undefined, cx: number, cy: number, size: number): void {
    doc.setDrawColor(...BRAND.icon);
    doc.setLineWidth(0.4);
    const s = size / 2;
    switch (shape) {
      // Three stacked rhombi — the classic "layers" glyph.
      case 'layers': {
        const w = s * 0.92, h = s * 0.34;
        doc.lines([[w, -h], [w, h], [-w, h]], cx - w, cy - s * 0.42, [1, 1], 'S', true);
        doc.lines([[w, h], [w, -h]], cx - w, cy + s * 0.18, [1, 1], 'S', false);
        doc.lines([[w, h], [w, -h]], cx - w, cy + s * 0.62, [1, 1], 'S', false);
        break;
      }
      case 'mountain':
        doc.lines([[s, -s * 0.9], [s, s * 0.9], [-2 * s, 0]], cx - s, cy + s * 0.45, [1, 1], 'S', true);
        break;
      // Isometric box: hexagon outline with a Y joining its centre to the top and lower corners.
      case 'cube': {
        const r = s * 0.85, rx = r * 0.87, half = r * 0.5;
        doc.lines([[rx, half], [0, r], [-rx, half], [-rx, -half], [0, -r]], cx, cy - r, [1, 1], 'S', true);
        doc.line(cx, cy, cx, cy - r);
        doc.line(cx, cy, cx + rx, cy + half);
        doc.line(cx, cy, cx - rx, cy + half);
        break;
      }
      case 'size':
        doc.line(cx - s * 0.8, cy + s * 0.8, cx + s * 0.8, cy - s * 0.8);
        doc.line(cx - s * 0.8, cy + s * 0.8, cx - s * 0.2, cy + s * 0.8);
        doc.line(cx - s * 0.8, cy + s * 0.8, cx - s * 0.8, cy + s * 0.2);
        doc.line(cx + s * 0.8, cy - s * 0.8, cx + s * 0.2, cy - s * 0.8);
        doc.line(cx + s * 0.8, cy - s * 0.8, cx + s * 0.8, cy - s * 0.2);
        break;
      // Square with a dashed internal grid — an "area" glyph.
      case 'grid': {
        const a = s * 0.8, g = s * 0.22;
        doc.rect(cx - a, cy - a, a * 2, a * 2);
        doc.line(cx, cy - a, cx, cy - g);
        doc.line(cx, cy + g, cx, cy + a);
        doc.line(cx - a, cy, cx - g, cy);
        doc.line(cx + g, cy, cx + a, cy);
        break;
      }
      // Hand-drawn rupee sign — jsPDF's core fonts have no ₹ glyph, so it's vectors: two top bars plus the diagonal leg.
      case 'rupee': {
        const w = s * 0.68;
        const y1 = cy - s * 0.85, y2 = cy - s * 0.3;
        doc.line(cx - w, y1, cx + w, y1);
        doc.line(cx - w, y2, cx + w, y2);
        doc.line(cx - w * 0.15, y2, cx + w * 0.7, cy + s * 0.9);
        break;
      }
      case 'pin':
        doc.circle(cx, cy - s * 0.2, s * 0.7);
        doc.line(cx, cy + s * 0.4, cx, cy + s * 0.9);
        break;
      case 'tag':
        doc.rect(cx - s * 0.8, cy - s * 0.55, s * 1.6, s * 1.1);
        break;
      case 'note':
        doc.rect(cx - s * 0.7, cy - s * 0.85, s * 1.4, s * 1.7);
        doc.line(cx - s * 0.4, cy - s * 0.2, cx + s * 0.4, cy - s * 0.2);
        doc.line(cx - s * 0.4, cy + s * 0.25, cx + s * 0.4, cy + s * 0.25);
        break;
      case 'phone':
        doc.setLineWidth(s * 0.45);
        doc.line(cx - s * 0.55, cy + s * 0.55, cx + s * 0.55, cy - s * 0.55);
        doc.setLineWidth(0.5);
        doc.circle(cx - s * 0.55, cy + s * 0.55, s * 0.22, 'S');
        doc.circle(cx + s * 0.55, cy - s * 0.55, s * 0.22, 'S');
        break;
      case 'globe':
        doc.circle(cx, cy, s * 0.8);
        doc.ellipse(cx, cy, s * 0.35, s * 0.8);
        doc.line(cx - s * 0.8, cy, cx + s * 0.8, cy);
        break;
      default:
        doc.circle(cx, cy, s * 0.6);
    }
  }

  /**
   * Draws a product photo into the given frame, "contain"-fit: scaled down,
   * keeping its real proportions, until the WHOLE photo fits inside the
   * frame, then centred. Nothing is ever cropped, so the full slab is always
   * visible. The frame itself stays a fixed size (same for every slab); when
   * a photo's shape doesn't match the frame, the leftover strips on the sides
   * or top/bottom show the cream frame background, like a mat around a print.
   *
   * Because the drawn photo is never larger than the frame, it can't spill
   * onto the details beside it — no clipping is needed.
   */
  private drawImageBox(doc: any, sel: SlabSelection, box: { x: number; y: number; w: number; h: number }, imageMap: Map<string, string>): void {
    doc.setFillColor(...BRAND.labelBg);
    doc.rect(box.x, box.y, box.w, box.h, 'F');
    const dataUrl = imageMap.get(sel.product.id);
    if (dataUrl) {
      try {
        const { width: srcW, height: srcH } = doc.getImageProperties(dataUrl);
        const srcRatio = srcW / srcH;
        const boxRatio = box.w / box.h;
        const drawW = srcRatio > boxRatio ? box.w : box.h * srcRatio;
        const drawH = srcRatio > boxRatio ? box.w / srcRatio : box.h;
        const drawX = box.x + (box.w - drawW) / 2;
        const drawY = box.y + (box.h - drawH) / 2;
        doc.addImage(dataUrl, this.dataUrlFormat(dataUrl), drawX, drawY, drawW, drawH);
      } catch {
        // Skip a broken image rather than failing the whole card.
      }
    }
  }

  /**
   * The label|value field grid used by both the Standard and Premium
   * layouts: a peach label column carrying the icon + label, a hairline
   * between each row, and two vertical rules — the table's left edge and
   * the label/value divider. Deliberately open on the top, right and bottom
   * (no enclosing box), matching the approved design.
   */
  private drawFieldTable(doc: any, sel: SlabSelection, fields: InfoKey[], box: { x: number; y: number; w: number; h: number }, labelRatio = 0.35): void {
    const labelColW = box.w * labelRatio;
    // Drop fields with nothing to show (e.g. a slab with no note) before
    // sizing the rows, so they don't leave an empty gap in the table.
    const rows = fields
      .map(key => ({ key, value: this.infoValue(sel, key) }))
      .filter((r): r is { key: InfoKey; value: string } => r.value != null);
    const rowH = rows.length ? box.h / rows.length : 0;
    const fontSize = Math.max(7.5, Math.min(10, rowH * 0.5));

    rows.forEach(({ key, value }, i) => {
      const rowY = box.y + i * rowH;

      doc.setFillColor(...BRAND.labelBg);
      doc.rect(box.x, rowY, labelColW, rowH, 'F');
      this.drawFieldIcon(doc, FIELD_ICONS[key], box.x + 5, rowY + rowH / 2, 4.2);

      // Baseline comes from the row's nominal size so every row stays aligned
      // even when one cell has to shrink to fit.
      const baseline = rowY + rowH / 2 + fontSize * 0.32;

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...BRAND.dark);
      this.fitFontSize(doc, INFO_LABELS[key], labelColW - 12, fontSize);
      doc.text(INFO_LABELS[key], box.x + 9.5, baseline);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(20, 18, 16);
      this.fitFontSize(doc, value, box.w - labelColW - 9, fontSize);
      doc.text(value, box.x + labelColW + 5, baseline);

      if (i > 0) {
        doc.setDrawColor(...BRAND.hairline);
        doc.line(box.x, rowY, box.x + box.w, rowY);
      }
    });

    doc.setDrawColor(...BRAND.hairline);
    doc.line(box.x, box.y, box.x, box.y + box.h);
    doc.line(box.x + labelColW, box.y, box.x + labelColW, box.y + box.h);
  }

  /** One inline "icon  Label: Value" row-segment, vertically centered on cy — used by the Quick layout's compact two-up rows. */
  private drawInlineLabelValue(doc: any, key: InfoKey, value: string, x: number, cy: number, w: number, fontSize: number): void {
    const label = QUICK_LABEL_OVERRIDES[key] ?? INFO_LABELS[key];
    this.drawFieldIcon(doc, FIELD_ICONS[key], x + 2.2, cy, 3.6);

    const textX = x + 5.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...BRAND.muted);
    const labelStr = `${label}: `;
    doc.text(labelStr, textX, cy + fontSize * 0.32);
    const labelW = doc.getTextWidth(labelStr);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND.dark);
    this.fitFontSize(doc, value, Math.max(4, w - 6.5 - labelW), fontSize);
    doc.text(value, textX + labelW, cy + fontSize * 0.32);
  }

  // ── PREMIUM: one slab per page — big photo, code + sublabel, a rich field table ──
  private drawPremiumCard(doc: any, sel: SlabSelection, box: { x: number; y: number; w: number; h: number }, imageMap: Map<string, string>): void {
    const p = sel.product;
    const showImage = this.isInfoOn('slabImage');
    const photoH = showImage ? box.h * 0.52 : 0;
    let y = box.y;

    if (showImage) {
      this.drawImageBox(doc, sel, { x: box.x, y, w: box.w, h: photoH }, imageMap);
      y += photoH + 6;
    }

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND.dark);
    this.fitFontSize(doc, this.slabCode(p), box.w, 17, 10);
    doc.text(this.slabCode(p), box.x, y);
    y += 5.5;

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...BRAND.muted);
    this.fitFontSize(doc, this.spaced('PREMIUM LOT - SINGLE SLAB DISPLAY'), box.w, 8.5);
    doc.text(this.spaced('PREMIUM LOT - SINGLE SLAB DISPLAY'), box.x, y);
    y += 7;

    this.drawFieldTable(doc, sel, PREMIUM_FIELDS, { x: box.x, y, w: box.w, h: box.y + box.h - y });
  }

  private renderPremium(doc: any, selected: SlabSelection[], imageMap: Map<string, string>, margin: number, pageWidth: number, pageHeight: number, startY: number): void {
    // Same fixed height on every page (page 1 carries the header and is the
    // tightest), so each slab's photo comes out identically sized.
    const cardH = pageHeight - margin - startY;
    selected.forEach((sel, i) => {
      const top = i === 0 ? startY : margin + (pageHeight - margin * 2 - cardH) / 2;
      if (i > 0) this.addPage(doc, pageWidth, pageHeight);
      this.drawPremiumCard(doc, sel, { x: margin, y: top, w: pageWidth - margin * 2, h: cardH }, imageMap);
    });
  }

  // ── STANDARD: two slabs per page — photo on the left, code + bordered field table on the right ──
  private drawStandardCard(doc: any, sel: SlabSelection, box: { x: number; y: number; w: number; h: number }, imageMap: Map<string, string>): void {
    const p = sel.product;
    // Fixed photo width and gutter (not percentages) so every slab's photo
    // comes out exactly the same size, with the same breathing room before
    // the details — capped against the card width for non-A4 page sizes.
    const showImage = this.isInfoOn('slabImage');
    const gap = showImage ? Math.min(STD_PHOTO_GUTTER, box.w * 0.08) : 0;
    const photoW = showImage ? Math.min(STD_PHOTO_W, box.w * 0.45) : 0;
    const rightX = box.x + photoW + gap;
    const rightW = box.w - photoW - gap;

    if (showImage) {
      this.drawImageBox(doc, sel, { x: box.x, y: box.y, w: photoW, h: box.h }, imageMap);
    }

    const headingH = Math.min(box.h * 0.16, 13);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND.dark);
    this.fitFontSize(doc, this.slabCode(p), rightW, Math.max(13, Math.min(16, box.h * 0.13)), 9);
    doc.text(this.slabCode(p), rightX, box.y + headingH * 0.62);

    const tableY = box.y + headingH + 3;
    this.drawFieldTable(doc, sel, STANDARD_FIELDS, { x: rightX, y: tableY, w: rightW, h: box.y + box.h - tableY }, 0.46);
  }

  private renderStandard(doc: any, selected: SlabSelection[], imageMap: Map<string, string>, margin: number, pageWidth: number, pageHeight: number, startY: number): void {
    const gap = 10;
    // One card height for the whole document. Page 1 is the tightest (it
    // carries the header), so size every card to fit there and reuse it —
    // otherwise cards, and the photos in them, come out noticeably bigger
    // from page 2 onwards. Later pages centre the pair in the free space.
    const cardH = (pageHeight - margin - startY - gap) / 2;
    const laterPageTop = margin + Math.max(0, (pageHeight - margin * 2 - (cardH * 2 + gap)) / 2);

    selected.forEach((sel, i) => {
      const pageIndex = Math.floor(i / 2);
      const slot = i % 2;
      if (i > 0 && slot === 0) this.addPage(doc, pageWidth, pageHeight);
      const top = pageIndex === 0 ? startY : laterPageTop;
      const y = top + slot * (cardH + gap);
      this.drawStandardCard(doc, sel, { x: margin, y, w: pageWidth - margin * 2, h: cardH }, imageMap);
      if (slot === 0 && i !== selected.length - 1) {
        doc.setDrawColor(...BRAND.hairline);
        doc.line(margin, y + cardH + gap / 2, pageWidth - margin, y + cardH + gap / 2);
      }
    });
  }

  // ── QUICK: four slabs per page — bordered card, photo, then compact two-up zebra-striped rows ──
  private drawQuickCard(doc: any, sel: SlabSelection, box: { x: number; y: number; w: number; h: number }, imageMap: Map<string, string>): void {
    const p = sel.product;
    const pad = 4;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BRAND.hairline);
    doc.setLineWidth(0.4);
    doc.roundedRect(box.x, box.y, box.w, box.h, 3, 3, 'FD');
    doc.setLineWidth(0.2);

    const innerX = box.x + pad;
    const innerW = box.w - pad * 2;
    let y = box.y + pad;

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND.dark);
    this.fitFontSize(doc, this.slabCode(p), innerW, Math.max(11, Math.min(13, box.w * 0.12)), 7);
    doc.text(this.slabCode(p), innerX, y + 4.5);
    y += 8;

    const showImage = this.isInfoOn('slabImage');
    if (showImage) {
      const photoH = box.h * 0.36;
      this.drawImageBox(doc, sel, { x: innerX, y, w: innerW, h: photoH }, imageMap);
      y += photoH + 3;
    }

    const rows: InfoKey[][] = [['collection', 'stoneName'], ['thickness', 'size'], ['totalSqft', 'slabCount'], ['rate']];
    if (sel.note.trim()) rows.push(['note']);
    const rowsBottom = box.y + box.h - pad;
    const rowH = (rowsBottom - y) / rows.length;
    const fontSize = Math.max(6.5, Math.min(8, rowH * 0.6));

    rows.forEach((fields, ri) => {
      const rowY = y + ri * rowH;
      if (ri % 2 === 1) {
        doc.setFillColor(...BRAND.labelBg);
        doc.rect(innerX, rowY, innerW, rowH, 'F');
      }
      const fieldW = innerW / fields.length;
      fields.forEach((key, fi) => {
        const raw = this.infoValue(sel, key);
        if (raw == null) return;
        const value = key === 'totalSqft' ? `${raw} Sqft` : raw;
        this.drawInlineLabelValue(doc, key, value, innerX + fi * fieldW, rowY + rowH / 2, fieldW, fontSize);
      });
    });
  }

  private renderQuick(doc: any, selected: SlabSelection[], imageMap: Map<string, string>, margin: number, pageWidth: number, pageHeight: number, startY: number): void {
    const gap = 6, cols = 2, rows = 2, perPage = cols * rows;
    const cardW = (pageWidth - margin * 2 - gap) / cols;
    // Fixed for the whole document, sized to page 1 (the tightest, since it
    // carries the header) so every card and photo matches on every page.
    const cardH = (pageHeight - margin - startY - gap) / rows;
    const laterPageTop = margin + Math.max(0, (pageHeight - margin * 2 - (cardH * rows + gap)) / 2);

    selected.forEach((sel, i) => {
      const pageIndex = Math.floor(i / perPage);
      const posInPage = i % perPage;
      if (i > 0 && posInPage === 0) this.addPage(doc, pageWidth, pageHeight);
      const top = pageIndex === 0 ? startY : laterPageTop;
      const col = posInPage % cols;
      const row = Math.floor(posInPage / cols);
      const x = margin + col * (cardW + gap);
      const y = top + row * (cardH + gap);
      this.drawQuickCard(doc, sel, { x, y, w: cardW, h: cardH }, imageMap);
    });
  }

  private renderPriceList(doc: any, autoTable: any, selected: SlabSelection[], margin: number, startY: number): void {
    const keys = this.checkedInfoKeys();
    autoTable(doc, {
      head: [keys.map(k => INFO_LABELS[k])],
      body: selected.map(sel => keys.map(k => this.infoValue(sel, k) ?? '—')),
      startY,
      styles: { fontSize: 8 },
      headStyles: { fillColor: BRAND.orange },
      margin: { left: margin, right: margin },
    });
  }

  /** Stamps the "Page X of Y" footer on every page — done last, once the true page count is known. */
  private drawFooters(doc: any, pageWidth: number, pageHeight: number, margin: number): void {
    const totalPages = doc.internal.getNumberOfPages();
    const y = pageHeight - margin / 2 - 2;

    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);

      doc.setFont('times', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(...BRAND.muted);
      const pageText = `Page ${i} of ${totalPages}`;
      const pageTextWidth = doc.getTextWidth(pageText);
      doc.text(pageText, pageWidth - margin, y, { align: 'right' });

      // One rule across the page, stopping short of the counter.
      doc.setDrawColor(...BRAND.hairline);
      doc.line(margin, y - 1.3, pageWidth - margin - pageTextWidth - 8, y - 1.3);
    }
  }

  /** Builds the jsPDF document for the current selection + settings. Shared by preview and direct download. */
  private async buildDocument(selected: SlabSelection[]): Promise<any> {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 12;

    this.paintPageBackground(doc, pageWidth, pageHeight);
    const startY = this.drawHeader(doc, pageWidth, margin);
    const imageMap = this.isInfoOn('slabImage') ? await this.loadImageMap(selected) : new Map<string, string>();

    switch (this.layoutFormat) {
      case 'standard':  this.renderStandard(doc, selected, imageMap, margin, pageWidth, pageHeight, startY); break;
      case 'quick':     this.renderQuick(doc, selected, imageMap, margin, pageWidth, pageHeight, startY); break;
      case 'pricelist': this.renderPriceList(doc, autoTable, selected, margin, startY); break;
      default:          this.renderPremium(doc, selected, imageMap, margin, pageWidth, pageHeight, startY); break;
    }

    if (this.layoutFormat !== 'pricelist') {
      this.drawFooters(doc, pageWidth, pageHeight, margin);
    }

    return doc;
  }

  /** Builds the catalogue PDF and opens it in an in-page preview — nothing is downloaded yet. */
  async previewPdf(): Promise<void> {
    if (this.isGenerating) return;
    const selected = this.selectedSelections;
    if (!selected.length) {
      this.toast.showError('Select at least one slab to generate the catalogue.');
      return;
    }

    this.isGenerating = true;
    try {
      this.previewSelected = selected;
      const doc = await this.buildDocument(selected);
      const blob = doc.output('blob');
      this.clearPreviewUrl();
      this.previewBlobUrl = URL.createObjectURL(blob);
      this.previewUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.previewBlobUrl);
      this.previewDoc = doc;
      this.showPreview = true;
    } catch {
      this.toast.showError('Failed to generate the catalogue PDF.');
    } finally {
      this.isGenerating = false;
    }
  }

  /** Debounced so flipping several checkboxes in a row rebuilds the PDF once, not on every single click. */
  schedulePreviewRefresh(): void {
    if (!this.showPreview) return;
    if (this.previewRefreshTimer) clearTimeout(this.previewRefreshTimer);
    this.previewRefreshTimer = setTimeout(() => this.refreshPreview(), 350);
  }

  private async refreshPreview(): Promise<void> {
    if (!this.previewSelected.length) return;
    this.isRefreshingPreview = true;
    try {
      const doc = await this.buildDocument(this.previewSelected);
      const blob = doc.output('blob');
      this.clearPreviewUrl();
      this.previewBlobUrl = URL.createObjectURL(blob);
      this.previewUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.previewBlobUrl);
      this.previewDoc = doc;
    } catch {
      // Keep whatever preview was already showing rather than erroring on every toggle.
    } finally {
      this.isRefreshingPreview = false;
    }
  }

  /** "Generate PDF Catalogue" — builds and downloads immediately, no preview gate. */
  async generateAndDownload(): Promise<void> {
    if (this.isGenerating) return;
    const selected = this.selectedSelections;
    if (!selected.length) {
      this.toast.showError('Select at least one slab to generate the catalogue.');
      return;
    }

    this.isGenerating = true;
    try {
      const doc = await this.buildDocument(selected);
      doc.save(this.filenameFor());
      this.toast.showSuccess('Catalogue downloaded.');
    } catch {
      this.toast.showError('Failed to generate the catalogue PDF.');
    } finally {
      this.isGenerating = false;
    }
  }

  /** User approved the preview — actually save the file. */
  confirmDownload(): void {
    if (!this.previewDoc) return;
    this.previewDoc.save(this.filenameFor());
    this.closePreview();
    this.toast.showSuccess('Catalogue downloaded.');
  }

  closePreview(): void {
    this.showPreview = false;
    this.previewDoc = null;
    this.previewSelected = [];
    if (this.previewRefreshTimer) {
      clearTimeout(this.previewRefreshTimer);
      this.previewRefreshTimer = null;
    }
    this.clearPreviewUrl();
  }

  private clearPreviewUrl(): void {
    if (this.previewBlobUrl) {
      URL.revokeObjectURL(this.previewBlobUrl);
      this.previewBlobUrl = null;
    }
    this.previewUrl = null;
  }
}
