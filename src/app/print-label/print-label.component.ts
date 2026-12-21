import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Product } from '../model/product';
import { ProductService } from '../services/product.service';
import { ToastService } from '../services/toast.service';
import { CatalogueLookupService } from '../services/catalogue-lookup.service';

/**
 * A single printable product label, matching the SETU Marble & Handicrafts
 * sticker format (Product Code / Product Name / Material / Size / Area /
 * Thickness / No of Slabs / Finishing), opened from Slab Inventory or a
 * product's own page. The on-screen controls are hidden via @media print, so
 * only the label itself ever reaches the printer.
 */
@Component({
  selector: 'app-print-label',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './print-label.component.html',
  styleUrl: './print-label.component.css',
})
export class PrintLabelComponent implements OnInit {
  product: Product = new Product();
  isLoading = false;
  loadFailed = false;

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private productService: ProductService,
    private toastService: ToastService,
    private catalogueLookup: CatalogueLookupService,
  ) {
    const nav = this.router.getCurrentNavigation();
    const stateProduct = nav?.extras?.state?.['product'] as Product | undefined;
    if (stateProduct) this.product = stateProduct;
  }

  async ngOnInit(): Promise<void> {
    this.catalogueLookup.ensureLoaded();
    if (!this.product.id) {
      const id = this.route.snapshot.queryParamMap.get('id');
      if (id) await this.loadProductById(id);
    }
  }

  private async loadProductById(id: string): Promise<void> {
    this.isLoading = true;
    try {
      this.product = await firstValueFrom(this.productService.getProduct(id));
    } catch {
      this.loadFailed = true;
      this.toastService.showError('Failed to load product. It may have been deleted.');
    } finally {
      this.isLoading = false;
    }
  }

  goBack(): void {
    this.router.navigate(['/view-product'], { queryParams: { id: this.product.id } });
  }

  print(): void {
    window.print();
  }

  get isSlab(): boolean {
    return this.product?.category?.toLowerCase() === 'slab';
  }

  /** A slab's own slab number is its identity; blocks (and legacy slabs without one) fall back to productCode. */
  get productCode(): string {
    if (this.isSlab && this.product.slabNumber) return this.product.slabNumber;
    return this.product?.productCode || '—';
  }

  /** Trade Name (Marble Master) when linked, else the original Quality value — the stone's own name, as distinct from its collection. */
  get productName(): string {
    return this.catalogueLookup.stoneType(this.product) || '—';
  }

  /** Marble Master collection name when the product is linked to one, falling back to the stone name so the banner never reads blank. */
  get collectionTitle(): string {
    return (this.catalogueLookup.collectionName(this.product) || this.productName || 'Premium').toUpperCase();
  }

  get material(): string {
    return (this.product?.material || this.catalogueLookup.stoneFamily(this.product) || this.product?.productQuality || '—').toUpperCase();
  }

  get sizeLabel(): string {
    if (!this.product?.productLength && !this.product?.productWidth) return '—';
    return `${this.product.productLength || '—'} × ${this.product.productWidth || '—'}`;
  }

  /** Total sqft — pieces' measured area when present (Slabs), else the flat size/sqft fields. */
  get areaLabel(): string {
    let val = 0;
    if (this.product?.pieces?.length) {
      val = this.product.pieces.reduce((s, p) => s + (Number(p.recheckedTotalArea) || Number(p.totalArea) || 0), 0);
    }
    if (!val) val = Number(this.product?.size) || Number(this.product?.sqft) || 0;
    if (!val) return '—';
    return val % 1 === 0 ? `${val}` : val.toFixed(2);
  }

  get thicknessLabel(): string {
    return this.product?.productThickness ? `${this.product.productThickness}MM` : '—';
  }

  /** One piece in the Slab Entry Grid = one physical slab — see gridQuantity, falling back to pieces length / quantity for older records. */
  get noOfSlabsLabel(): string {
    const n = this.product?.gridQuantity || this.product?.pieces?.length || this.product?.quantity || 0;
    return n ? `${n} piece${n > 1 ? 's' : ''}` : '—';
  }

  get finishingLabel(): string {
    return (this.product?.productFinished || '—').toUpperCase();
  }

  /** Generated via a public QR API (no bundled QR library) — always points at the website, same as every physical label. */
  get qrCodeUrl(): string {
    const data = encodeURIComponent('https://www.setumarbles.com');
    return `https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=0&data=${data}`;
  }
}
