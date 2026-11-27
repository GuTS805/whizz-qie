/** The contract accepts at most 8192 image bytes; leave room for encryption overhead. */
export const MAX_IMAGE_BYTES = 7_500;

/**
 * Shrinks a camera frame or picked photo to a small JPEG that fits on-chain.
 * Tries smaller sizes and lower quality until it fits; throws if it never does.
 */
export async function compressImage(source: CanvasImageSource, width: number, height: number): Promise<Uint8Array> {
  for (const side of [320, 256, 200, 160]) {
    const scale = Math.min(1, side / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not available");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const q of [0.6, 0.45, 0.32, 0.22]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (!blob) throw new Error("Could not encode the photo");
      if (blob.size <= MAX_IMAGE_BYTES) return new Uint8Array(await blob.arrayBuffer());
    }
  }
  throw new Error("Photo is too detailed to fit on-chain, try another one");
}

export async function compressFile(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  try {
    return await compressImage(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export function jpegUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
}
