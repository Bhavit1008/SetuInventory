/**
 * Godowns that are split into sub-godowns. A product at one of these
 * locations also records which sub-godown it's in (Product.subGodown).
 * To split another godown, add it here — the Add Slab / Add Block forms,
 * the Warehouses menu and the Warehouse page all read from this list.
 */
export const SUB_GODOWNS: Record<string, string[]> = {
  Kishangarh: ['Showroom', 'Main Godown', 'Small Godown'],
};

/** Sub-godowns of a godown, or [] if it isn't split. Case-insensitive. */
export function subGodownsFor(location: string | null | undefined): string[] {
  const key = Object.keys(SUB_GODOWNS).find(k => k.toLowerCase() === (location || '').trim().toLowerCase());
  return key ? SUB_GODOWNS[key] : [];
}

/** URL form of a sub-godown name: "Main Godown" → "main-godown". */
export function subGodownSlug(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '-');
}

/** "Kishangarh · Showroom", or just "Kishangarh" when there's no sub-godown. */
export function godownLabel(location: string | null | undefined, subGodown: string | null | undefined): string {
  return [location, subGodown].filter(Boolean).join(' · ');
}

/** Filter value meaning "at a split godown but not given a sub-godown yet". */
export const UNASSIGNED_SUB_GODOWN = '__unassigned__';

/**
 * Sub-godown filter test. '' matches everything; UNASSIGNED_SUB_GODOWN
 * matches products whose sub-godown isn't one of their godown's; anything
 * else must equal the product's sub-godown.
 */
export function matchesSubGodown(p: { godownLocation?: string; subGodown?: string }, sub: string | null | undefined): boolean {
  if (!sub) return true;
  if (sub === UNASSIGNED_SUB_GODOWN) return !subGodownsFor(p.godownLocation).includes(p.subGodown || '');
  return (p.subGodown || '') === sub;
}
