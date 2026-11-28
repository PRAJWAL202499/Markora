import jsQR from 'jsqr';
import type { Options, QRCode } from 'jsqr';

// jsQR's CommonJS declaration is wrapped twice by NodeNext resolution; its
// runtime default is the decoder function in Node and the Vitest browser build.
const readQr = jsQR as unknown as (data: Uint8ClampedArray, width: number, height: number, options?: Options) => QRCode | null;

// Test-only compatible fixture: rasterize the actual SVG's square path commands
// into pixels, then use the independent jsQR decoder (not the qrcode encoder).
export function decodeRenderedQr(svg: Element): string {
  const cells = Number(svg.getAttribute('viewBox')?.split(' ')[2]), scale = 8, width = cells * scale;
  if (!Number.isInteger(cells) || cells < 21) throw new Error('Invalid rendered QR dimensions');
  const rgba = new Uint8ClampedArray(width * width * 4).fill(255);
  const path = svg.querySelector('path')?.getAttribute('d') ?? '';
  for (const match of path.matchAll(/M([0-9]+) ([0-9]+)h1v1h-1z/g)) {
    const x = Number(match[1]) * scale, y = Number(match[2]) * scale;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const index = ((y + dy) * width + x + dx) * 4;
      rgba[index] = 0; rgba[index + 1] = 0; rgba[index + 2] = 0;
    }
  }
  const result = readQr(rgba, width, width, { inversionAttempts: 'dontInvert' });
  if (!result) throw new Error('Independent QR decoder could not read the rendered SVG');
  return result.data;
}
