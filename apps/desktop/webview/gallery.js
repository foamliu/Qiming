/** Index math for stepping through a list of images, wrapping at both ends. */
export function stepIndex(index, delta, count) {
  if (!count || count < 1) return 0;
  return (((index + delta) % count) + count) % count;
}

/** Clamp a zoom factor to a usable range and round it to whole percent. */
export function clampZoom(scale, min = 0.5, max = 3) {
  const value = Number.isFinite(scale) ? scale : 1;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

/** One zoom step; panning only makes sense while the image is enlarged. */
export function zoomBy(scale, delta) {
  const next = clampZoom(scale + delta);
  return { scale: next, panning: next > 1 };
}

/** A readable download name for an image: /api/file?path= first, else the alt text. */
export function imageFileName(src, alt = "") {
  try {
    const path = new URL(src, "http://localhost").searchParams.get("path");
    const name = path ? path.split(/[\\/]/).pop() : "";
    if (name) return name;
  } catch {
    // Not a URL (a bare data: payload, say): fall through to the alt text.
  }
  const base = String(alt || "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w.-]+/g, "")
    .replace(/^-+|-+$/g, "");
  const name = base || "image";
  return /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.png`;
}
