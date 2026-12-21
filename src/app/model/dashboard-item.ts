/**
 * The slim product record the main dashboard works from — only the fields it
 * reads, served by the backend's /dashboard-products. A slab's pieces grid
 * arrives pre-summed as piecesCount / piecesSqft instead of the full grid.
 */
export interface DashboardItem {
  id: string;
  category?: string;
  productCode?: string;
  godownLocation?: string;
  subGodown?: string;
  productQuality?: string;
  status?: string;
  quantity?: number;
  gridQuantity?: number;
  size?: number;
  soldDate?: number;
  partyName?: string;
  sellingCost?: number;
  catalogueItemId?: string;
  createdAt?: number;
  piecesCount?: number;
  piecesSqft?: number;
}
