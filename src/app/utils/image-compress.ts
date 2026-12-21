/**
 * Longest edge, in px, a photo is resized to before upload. 2560px keeps it
 * sharp for zooming in on a slab while bringing a typical 12-50MP phone
 * photo (4-15MB) down to well under 1-2MB.
 */
const MAX_EDGE = 2560;
const JPEG_QUALITY = 0.85;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Reads an image file and returns it as a resized JPEG data URL, ready to
 * upload. Phone photos straight off the camera are routinely larger than
 * the upload limits (Cloudinary's 10MB per image, the server's 20MB per
 * request), which is what made "Image upload failed" happen.
 *
 * If the browser can't decode the file (e.g. HEIC outside Safari) the
 * original is returned unchanged rather than failing.
 */
export async function compressImageFile(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  return new Promise<string>(resolve => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(original);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      // Never make a small, already-efficient file bigger.
      resolve(compressed.length < original.length ? compressed : original);
    };
    img.onerror = () => resolve(original);
    img.src = original;
  });
}
