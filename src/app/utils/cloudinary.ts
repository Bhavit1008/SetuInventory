/**
 * Rewrites a Cloudinary delivery URL so the CDN serves a resized rendition
 * instead of the full-size camera original (often several MB). Anything that
 * isn't a Cloudinary upload URL — including base64 data URLs — is returned
 * unchanged.
 */
export function cloudinaryResize(url: string, transform: string): string {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
  return url.replace('/upload/', `/upload/${transform}/`);
}

/** Small square thumbnail for list/table rows (3x density for a ~30px box). */
export const THUMB_TRANSFORM = 'c_fill,w_96,h_96,q_auto,f_auto';

/**
 * Display sizes for on-screen images (see CdnImgPipe). q_auto/f_auto let the
 * CDN pick the format and quality for the browser, so even 'large' is a few
 * hundred KB instead of a multi-MB original.
 */
export const DISPLAY_TRANSFORMS = {
  /** Tiny row thumbnails (~30-60px boxes). */
  thumb: THUMB_TRANSFORM,
  /** Gallery strips and avatars (~60-100px boxes). */
  small: 'c_fill,w_200,h_200,q_auto,f_auto',
  /** Cards, hover previews and form previews (up to ~450px). */
  card: 'c_limit,w_600,h_600,q_auto,f_auto',
  /** Main gallery image and full-screen zoom. */
  large: 'c_limit,w_1600,h_1600,q_auto,f_auto',
} as const;

export type DisplaySize = keyof typeof DISPLAY_TRANSFORMS;

/**
 * PDF-ready rendition: longest edge capped at 900px, forced to JPEG. f_auto is
 * deliberately avoided here because it can return WebP/AVIF, which jsPDF
 * can't embed.
 */
export const PDF_PHOTO_TRANSFORM = 'c_limit,w_900,h_900,q_80,f_jpg';
