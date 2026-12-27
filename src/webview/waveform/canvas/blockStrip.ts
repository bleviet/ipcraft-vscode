/**
 * Paints the blocks of a row through an image one pixel high that is stretched to the height of
 * the wave. Blocks can alternate from pixel to pixel, and tens of thousands of rectangles take the
 * browser longer than a frame; the image costs the same whatever the blocks are.
 */

interface Strip {
  context: CanvasRenderingContext2D;
  image: ImageData;
  /** The pixels of `image`, one number each. */
  pixels: Uint32Array;
}

export interface BlockStyle {
  color: string;
  opacity: number;
}

let strip: Strip | null = null;
const pixelsByColor = new Map<string, number>();

function stripOf(width: number): Strip | null {
  if (strip?.image.width !== width) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return null;
    }
    const image = context.createImageData(width, 1);
    strip = { context, image, pixels: new Uint32Array(image.data.buffer) };
  }
  return strip;
}

/** The pixel that a style gives; the browser does the conversion, once. */
function pixelOf({ context }: Strip, { color, opacity }: BlockStyle): number {
  const key = `${color} ${opacity}`;
  let pixel = pixelsByColor.get(key);
  if (pixel === undefined) {
    context.clearRect(0, 0, 1, 1);
    context.globalAlpha = opacity;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    context.globalAlpha = 1;
    pixel = new Uint32Array(context.getImageData(0, 0, 1, 1).data.buffer)[0];
    pixelsByColor.set(key, pixel);
  }
  return pixel;
}

export interface BlockStrip {
  /**
   * Adds a block over the pixel columns `from`..`to` in the style with index `style`; the parts
   * outside the row are left out.
   */
  add: (from: number, to: number, style: number) => void;
  /** Draws the blocks between two heights of the canvas. */
  paint: (context: CanvasRenderingContext2D, top: number, bottom: number) => void;
}

/** An empty strip for a row `width` pixels wide. It is valid until the next one is started. */
export function startBlocks(width: number, styles: BlockStyle[]): BlockStrip | null {
  const current = stripOf(width);
  if (!current) {
    return null;
  }
  const { pixels, image } = current;
  pixels.fill(0);
  const stylePixels = styles.map((style) => pixelOf(current, style));
  return {
    add: (from, to, style) => {
      pixels.fill(stylePixels[style], Math.max(from, 0), Math.max(to, 0));
    },
    paint: (context, top, bottom) => {
      current.context.putImageData(image, 0, 0);
      context.imageSmoothingEnabled = false;
      context.drawImage(current.context.canvas, 0, 0, width, 1, 0, top, width, bottom - top);
    },
  };
}
