// Size a canvas for the screen's devicePixelRatio: the backing store gets
// `css × dpr` pixels, the element keeps its CSS size, and the context is
// scaled so callers keep drawing in CSS pixels.  Without this, canvases
// draw one backing pixel per CSS pixel and look blurry on HiDPI screens.

export function sizeCanvasForDPR(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): CanvasRenderingContext2D | null {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  // Assigning width/height also clears the canvas and resets its transform.
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}
