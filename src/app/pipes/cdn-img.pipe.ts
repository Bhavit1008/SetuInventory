import { Pipe, PipeTransform } from '@angular/core';
import { cloudinaryResize, DISPLAY_TRANSFORMS, DisplaySize } from '../utils/cloudinary';

/**
 * Serves an image at the size it's actually displayed at, instead of the
 * full-size original: `<img [src]="url | cdnImg:'thumb'">`.
 *
 * Screens used to load every photo at full camera resolution (~2.6MB) even
 * for a 30px thumbnail, which is what ran up the image-hosting bandwidth.
 * Only the displayed URL changes; stored URLs are untouched, and anything
 * that isn't a CDN URL (e.g. a base64 preview of a just-picked photo) passes
 * through as-is.
 */
@Pipe({ name: 'cdnImg', standalone: true })
export class CdnImgPipe implements PipeTransform {
  transform(url: string | null | undefined, size: DisplaySize = 'card'): string {
    return url ? cloudinaryResize(url, DISPLAY_TRANSFORMS[size]) : '';
  }
}
