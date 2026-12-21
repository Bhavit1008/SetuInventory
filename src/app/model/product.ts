import { SlabPieces } from './slab-pieces';
import { SourceBlockDetails } from './source-block-details';

export class Product {
  id: string = '';
  category: string = '';
  productCode: string = '';
  /** The slab's own identifying code — distinct from productCode (which may reference the source block). */
  slabNumber: string = '';
  godownLocation: string = '';
  /** Sub-godown within godownLocation, for godowns split into several (see model/godowns.ts) — e.g. Kishangarh: Showroom / Main Godown / Small Godown. */
  subGodown: string = '';
  productQuality: string = '';
  productFinished: string = '';
  productLength: number = 0;
  productHeight: number = 0;
  productThickness: number = 0;
  productWidth: number = 0;
  productWeight: number = 0;
  quantity: number = 0;
  size: number = 0;
  /** Piece count from the SLAB ENTRY GRID specifically (sum of each row's own Qty) — independent of quantity, which is entered directly in Slab Details. */
  gridQuantity: number = 0;
  /** Sqft from the SLAB ENTRY GRID specifically — independent of size, which comes from Slab Details' Size L × W × Quantity. */
  gridSqft: number = 0;
  exFactoryCost: number = 0;
  rate: number = 0;
  freightCost: number = 0;
  miscellaneousCost: number = 0;
  inHouseCost: number = 0;
  sellingCost: number = 0;
  royaltyCost: number = 0;
  status: string = '';
  description: string = '';
  pieces: SlabPieces[] = [];
  imageUrl: string = '';
  imageUrls: string[] = [];
  /** Which of imageUrls (Slabs only, for now) is the chosen thumbnail — used in preference to the piece/gallery fallback everywhere a product's photo is shown. */
  favoriteImageUrl: string = '';
  origin: string = '';
  material: string = '';
  product: string = '';

  // Captured when a product is marked Sold (see the Sold popup on view-product)
  partyName: string = '';
  soldQuantity: number = 0;   // Slabs only
  soldSqft: number = 0;       // Slabs only
  weightSold: number = 0;     // Blocks only (tons)
  soldDate: number | null = null; // epoch millis, picked via the Sold form's datepicker

  // Fields used by the dashboard (SearchPageComponent)
  sqft: number = 0;
  weightTons: number = 0;
  statusUpdatedAt: Date | string = '';

  createdAt: number = 0;

  /** Links a Block back to the catalogue (Marble Master) record it was created from. */
  catalogueItemId: string = '';

  /** Set only on a Slab that was converted from a Block — the block's own frozen details. */
  sourceBlock: SourceBlockDetails | null = null;
}