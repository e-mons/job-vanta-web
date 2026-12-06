/**
 * Resizes and compresses a resume profile photo using the Canvas API.
 * - Caps the longest dimension at maxDimension (default 400px) so JSONB payloads stay lightweight (~25-45KB).
 * - Always encodes as JPEG (never WebP) because `@react-pdf/renderer`'s `<Image>` only supports JPEG and PNG.
 * - Works entirely in the browser with zero server round-trip.
 */
export function compressProfileImage(
  file: File,
  maxDimension = 400,
  quality = 0.8
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(url);

      let { width, height } = img;
      if (width > height) {
        if (width > maxDimension) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        }
      } else if (height > maxDimension) {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 2D context not available."));
        return;
      }

      // Fill white background first (handles transparent PNGs cleanly for JPEG)
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      resolve(dataUrl);
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image for compression."));
    };

    img.src = url;
  });
}
