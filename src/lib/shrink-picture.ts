const SIZE = 1600;

const load = (file: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(src); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error("We couldn't read that picture. Try a PNG or JPEG.")); };
    img.src = src;
  });

/** Makes a big phone photo small enough to send quickly. */
export async function shrinkPicture(file: Blob): Promise<Blob> {
  const img = await load(file);
  const [w, h] = [img.naturalWidth || SIZE, img.naturalHeight || SIZE];
  const scale = Math.min(1, SIZE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const c = canvas.getContext("2d")!;
  // JPEG has no see-through parts, and would turn them black.
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.imageSmoothingQuality = "high";
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
  if (!blob) throw new Error("We couldn't read that picture. Try a PNG or JPEG.");
  return blob;
}
