/**
 * luma-pdf — Zero-Dependency Logo, SVG & Image Extractor
 *
 * - Converts inline <svg> primitives (<path>, <rect rx/ry>, <circle>, <ellipse>,
 *   <line>, <polygon>, <polyline>) directly into native infinite-sharpness PDF
 *   vector paths with full viewBox & CTM transform support.
 * - Falls back to 3x canvas rasterization composited on the effective ancestor
 *   background for complex SVGs (gradients, filters, masks) and for <img> /
 *   CSS background-image: url(...) logos.
 *
 * ZERO third-party dependencies.
 */

import {
  compositeColor,
  parseCssColor,
  type ClipRectPx,
  type CornerRadiiPx,
  type PdfPathCmd,
  type RgbColor,
  type VectorImageOp,
  type VectorSvgPathOp,
} from './vectorPdfCore';
import { canvasToFlateRgba } from './unicodeSupport';

const KAPPA = 0.55228475;

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function rgbToCss(c: RgbColor): string {
  return `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;
}

// ---------------------------------------------------------------------------
// Pure SVG path parser (M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z)
// ---------------------------------------------------------------------------
function tokenizeSvgPath(d: string): string[] {
  return d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
}

function arcToCubics(
  x1: number,
  y1: number,
  rxRaw: number,
  ryRaw: number,
  phiDeg: number,
  largeArc: number,
  sweep: number,
  x2: number,
  y2: number,
): Array<{ x1: number; y1: number; x2: number; y2: number; x: number; y: number }> {
  if ((x1 === x2 && y1 === y2) || rxRaw === 0 || ryRaw === 0) return [];
  let rx = Math.abs(rxRaw);
  let ry = Math.abs(ryRaw);
  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const factor = (largeArc === sweep ? -1 : 1) * Math.sqrt(den === 0 ? 0 : num / den);

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    const dot = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)));
    return sign * Math.acos(dot);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const segments = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const segAngle = dTheta / segments;
  const alpha = (4 / 3) * Math.tan(segAngle / 4);
  const out: Array<{ x1: number; y1: number; x2: number; y2: number; x: number; y: number }> = [];

  for (let i = 0; i < segments; i++) {
    const t0 = theta1 + i * segAngle;
    const t1 = t0 + segAngle;
    const c0 = Math.cos(t0);
    const s0 = Math.sin(t0);
    const c1 = Math.cos(t1);
    const s1 = Math.sin(t1);

    const p1x = c0 - alpha * s0;
    const p1y = s0 + alpha * c0;
    const p2x = c1 + alpha * s1;
    const p2y = s1 - alpha * c1;

    const map = (ux: number, uy: number) => ({
      x: cx + rx * (cosPhi * ux) - ry * (sinPhi * uy),
      y: cy + rx * (sinPhi * ux) + ry * (cosPhi * uy),
    });

    const cp1 = map(p1x, p1y);
    const cp2 = map(p2x, p2y);
    const end = map(c1, s1);
    out.push({ x1: cp1.x, y1: cp1.y, x2: cp2.x, y2: cp2.y, x: end.x, y: end.y });
  }
  return out;
}

export function parseSvgPathToCommands(
  d: string,
  mapPt: (x: number, y: number) => { x: number; y: number } = (x, y) => ({ x, y }),
): PdfPathCmd[] {
  const tokens = tokenizeSvgPath(d);
  const cmds: PdfPathCmd[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCx = 0;
  let lastCy = 0;
  let prevCmd = '';

  const nextNum = () => parseFloat(tokens[i++]);
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    } else if (!cmd) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const op = cmd.toUpperCase();

    if (op === 'M') {
      let first = true;
      while (hasNum()) {
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const p = mapPt(nx, ny);
        if (first) {
          cmds.push({ cmd: 'm', x: p.x, y: p.y });
          sx = nx;
          sy = ny;
          first = false;
        } else {
          cmds.push({ cmd: 'l', x: p.x, y: p.y });
        }
        cx = nx;
        cy = ny;
      }
      prevCmd = 'M';
      cmd = isRel ? 'l' : 'L';
    } else if (op === 'L') {
      while (hasNum()) {
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const p = mapPt(nx, ny);
        cmds.push({ cmd: 'l', x: p.x, y: p.y });
        cx = nx;
        cy = ny;
      }
      prevCmd = 'L';
    } else if (op === 'H') {
      while (hasNum()) {
        const nx = nextNum() + (isRel ? cx : 0);
        const p = mapPt(nx, cy);
        cmds.push({ cmd: 'l', x: p.x, y: p.y });
        cx = nx;
      }
      prevCmd = 'H';
    } else if (op === 'V') {
      while (hasNum()) {
        const ny = nextNum() + (isRel ? cy : 0);
        const p = mapPt(cx, ny);
        cmds.push({ cmd: 'l', x: p.x, y: p.y });
        cy = ny;
      }
      prevCmd = 'V';
    } else if (op === 'C') {
      while (hasNum()) {
        const x1 = nextNum() + (isRel ? cx : 0);
        const y1 = nextNum() + (isRel ? cy : 0);
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const p1 = mapPt(x1, y1);
        const p2 = mapPt(x2, y2);
        const p = mapPt(nx, ny);
        cmds.push({ cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y });
        lastCx = x2;
        lastCy = y2;
        cx = nx;
        cy = ny;
      }
      prevCmd = 'C';
    } else if (op === 'S') {
      while (hasNum()) {
        const x1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * cx - lastCx : cx;
        const y1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * cy - lastCy : cy;
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const p1 = mapPt(x1, y1);
        const p2 = mapPt(x2, y2);
        const p = mapPt(nx, ny);
        cmds.push({ cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y });
        lastCx = x2;
        lastCy = y2;
        cx = nx;
        cy = ny;
        prevCmd = 'S';
      }
    } else if (op === 'Q') {
      while (hasNum()) {
        const qx = nextNum() + (isRel ? cx : 0);
        const qy = nextNum() + (isRel ? cy : 0);
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const c1x = cx + (2 / 3) * (qx - cx);
        const c1y = cy + (2 / 3) * (qy - cy);
        const c2x = nx + (2 / 3) * (qx - nx);
        const c2y = ny + (2 / 3) * (qy - ny);
        const p1 = mapPt(c1x, c1y);
        const p2 = mapPt(c2x, c2y);
        const p = mapPt(nx, ny);
        cmds.push({ cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y });
        lastCx = qx;
        lastCy = qy;
        cx = nx;
        cy = ny;
        prevCmd = 'Q';
      }
    } else if (op === 'T') {
      while (hasNum()) {
        const qx = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cx - lastCx : cx;
        const qy = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cy - lastCy : cy;
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const c1x = cx + (2 / 3) * (qx - cx);
        const c1y = cy + (2 / 3) * (qy - cy);
        const c2x = nx + (2 / 3) * (qx - nx);
        const c2y = ny + (2 / 3) * (qy - ny);
        const p1 = mapPt(c1x, c1y);
        const p2 = mapPt(c2x, c2y);
        const p = mapPt(nx, ny);
        cmds.push({ cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y });
        lastCx = qx;
        lastCy = qy;
        cx = nx;
        cy = ny;
        prevCmd = 'T';
      }
    } else if (op === 'A') {
      while (hasNum()) {
        const rx = nextNum();
        const ry = nextNum();
        const rot = nextNum();
        const la = nextNum();
        const sw = nextNum();
        const nx = nextNum() + (isRel ? cx : 0);
        const ny = nextNum() + (isRel ? cy : 0);
        const cubics = arcToCubics(cx, cy, rx, ry, rot, la, sw, nx, ny);
        for (const cb of cubics) {
          const p1 = mapPt(cb.x1, cb.y1);
          const p2 = mapPt(cb.x2, cb.y2);
          const p = mapPt(cb.x, cb.y);
          cmds.push({ cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: p.x, y: p.y });
        }
        cx = nx;
        cy = ny;
      }
      prevCmd = 'A';
    } else if (op === 'Z') {
      cmds.push({ cmd: 'h' });
      cx = sx;
      cy = sy;
      prevCmd = 'Z';
      cmd = '';
    } else {
      break;
    }
  }

  return cmds;
}

// ---------------------------------------------------------------------------
// Helpers to convert <rect>, <circle>, <ellipse>, <polygon>, <polyline>, <line>
// ---------------------------------------------------------------------------
function roundedRectCommands(
  x: number,
  y: number,
  w: number,
  h: number,
  rxRaw: number,
  ryRaw: number,
  mapPt: (px: number, py: number) => { x: number; y: number },
): PdfPathCmd[] {
  const rx = Math.min(w / 2, Math.max(0, rxRaw));
  const ry = Math.min(h / 2, Math.max(0, ryRaw));
  const m = (px: number, py: number) => mapPt(px, py);

  if (rx < 0.05 && ry < 0.05) {
    const p0 = m(x, y);
    const p1 = m(x + w, y);
    const p2 = m(x + w, y + h);
    const p3 = m(x, y + h);
    return [
      { cmd: 'm', ...p0 },
      { cmd: 'l', ...p1 },
      { cmd: 'l', ...p2 },
      { cmd: 'l', ...p3 },
      { cmd: 'h' },
    ];
  }

  const r = x + w;
  const b = y + h;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const c = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number): PdfPathCmd => {
    const p1 = m(x1, y1);
    const p2 = m(x2, y2);
    const pe = m(ex, ey);
    return { cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: pe.x, y: pe.y };
  };
  return [
    { cmd: 'm', ...m(x + rx, y) },
    { cmd: 'l', ...m(r - rx, y) },
    c(r - rx + kx, y, r, y + ry - ky, r, y + ry),
    { cmd: 'l', ...m(r, b - ry) },
    c(r, b - ry + ky, r - rx + kx, b, r - rx, b),
    { cmd: 'l', ...m(x + rx, b) },
    c(x + rx - kx, b, x, b - ry + ky, x, b - ry),
    { cmd: 'l', ...m(x, y + ry) },
    c(x, y + ry - ky, x + rx - kx, y, x + rx, y),
    { cmd: 'h' },
  ];
}

function ellipseCommands(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  mapPt: (px: number, py: number) => { x: number; y: number },
): PdfPathCmd[] {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const c = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number): PdfPathCmd => {
    const p1 = mapPt(x1, y1);
    const p2 = mapPt(x2, y2);
    const pe = mapPt(ex, ey);
    return { cmd: 'c', x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, x: pe.x, y: pe.y };
  };
  return [
    { cmd: 'm', ...mapPt(cx + rx, cy) },
    c(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
    c(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
    c(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
    c(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
    { cmd: 'h' },
  ];
}

function parseSvgPaintColor(raw: string | null | undefined, currentColor: RgbColor): RgbColor | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (!v || v === 'none' || v === 'transparent') return undefined;
  if (v === 'currentcolor') return currentColor;
  if (v.startsWith('url(')) return undefined;
  return parseCssColor(raw) ?? undefined;
}

function getAccumulatedSvgAncestorOpacity(node: Element, svgRoot: SVGSVGElement, win: Window): number {
  let acc = 1;
  let cur: Element | null = node.parentElement;
  while (cur && cur !== svgRoot) {
    const cs = win.getComputedStyle(cur);
    const val = parseFloat(cs.opacity);
    if (!Number.isNaN(val)) {
      acc *= Math.min(1, Math.max(0, val));
    }
    cur = cur.parentElement;
  }
  return acc;
}

function parseDashArray(raw: string | null | undefined, strokeScale: number): number[] | undefined {
  if (!raw || raw === 'none') return undefined;
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map((s) => parseFloat(s))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (!nums.length || nums.every((n) => n === 0)) return undefined;
  return nums.map((n) => n * strokeScale);
}

/**
 * Computes exact SVG viewBox -> box coordinate scale & offset honoring
 * preserveAspectRatio alignment (xMin/xMid/xMax, yMin/yMid/yMax) and meet/slice/none.
 */
export function computeSvgViewBoxTransform(
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  vbX: number,
  vbY: number,
  vbW: number,
  vbH: number,
  preserveAspectRatio: string | null | undefined,
): { sx: number; sy: number; ox: number; oy: number } {
  const safeVbW = vbW > 0 ? vbW : Math.max(1, boxW);
  const safeVbH = vbH > 0 ? vbH : Math.max(1, boxH);
  const scaleX = boxW / safeVbW;
  const scaleY = boxH / safeVbH;
  const raw = (preserveAspectRatio ?? 'xMidYMid meet').trim();
  const tokens = raw.split(/\s+/);
  const align = tokens[0] || 'xMidYMid';
  const mode = tokens[1] === 'slice' ? 'slice' : 'meet';

  if (align === 'none') {
    return {
      sx: scaleX,
      sy: scaleY,
      ox: boxX - vbX * scaleX,
      oy: boxY - vbY * scaleY,
    };
  }

  const uniformScale = mode === 'slice' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  const drawnW = safeVbW * uniformScale;
  const drawnH = safeVbH * uniformScale;
  const extraX = boxW - drawnW;
  const extraY = boxH - drawnH;

  let alignOffsetX = extraX / 2;
  if (align.startsWith('xMin')) alignOffsetX = 0;
  else if (align.startsWith('xMax')) alignOffsetX = extraX;

  let alignOffsetY = extraY / 2;
  if (align.endsWith('YMin')) alignOffsetY = 0;
  else if (align.endsWith('YMax')) alignOffsetY = extraY;

  return {
    sx: uniformScale,
    sy: uniformScale,
    ox: boxX + alignOffsetX - vbX * uniformScale,
    oy: boxY + alignOffsetY - vbY * uniformScale,
  };
}

/**
 * Extracts inline <svg> as pure native PDF vector paths when possible,
 * or falls back to a crisp transparent FlateDecode/SMask raster XObject if
 * complex gradients/filters/masks/<text> exist. Always clips to SVG bounds.
 */
export async function extractSvgOps(
  svgEl: SVGSVGElement,
  win: Window,
  effectiveBg: RgbColor,
  accumulatedOpacity: number,
  nextZ: () => number,
  options?: {
    clipRect?: ClipRectPx;
    onWarning?: (message: string) => void;
    transform?: { matrix: [number, number, number, number, number, number]; originX: number; originY: number };
    localBox?: { x: number; y: number; w: number; h: number };
  },
): Promise<Array<VectorSvgPathOp | VectorImageOp>> {
  const rect = svgEl.getBoundingClientRect();
  const box = options?.localBox ?? { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
  if (box.w < 1 || box.h < 1) return [];

  const csSvg = win.getComputedStyle(svgEl);
  const svgClip: ClipRectPx = options?.clipRect
    ? {
        x: Math.max(box.x, options.clipRect.x),
        y: Math.max(box.y, options.clipRect.y),
        w: Math.max(0, Math.min(box.x + box.w, options.clipRect.x + options.clipRect.w) - Math.max(box.x, options.clipRect.x)),
        h: Math.max(0, Math.min(box.y + box.h, options.clipRect.y + options.clipRect.h) - Math.max(box.y, options.clipRect.y)),
      }
    : { x: box.x, y: box.y, w: box.w, h: box.h };

  // Complex SVG effects (<text>, gradients, filters, masks, patterns, images) or rotated SVGs
  // fall back cleanly to crisp 3x transparent alpha raster XObject preserving inherited styles & opacity.
  const isComplex = Boolean(
    svgEl.querySelector('linearGradient, radialGradient, filter, mask, pattern, image, text') ||
      options?.transform,
  );
  if (isComplex) {
    const imgOp = await rasterizeSvgToImageOp(
      svgEl,
      box,
      csSvg,
      effectiveBg,
      accumulatedOpacity,
      nextZ(),
      options?.clipRect,
      options?.transform,
      options?.onWarning,
    );
    return imgOp ? [imgOp] : [];
  }

  const currentColor = parseCssColor(csSvg.color) ?? { r: 0, g: 0, b: 0, a: 1 };

  // Compute viewBox -> page-pixel mapping
  const vbAttr = svgEl.getAttribute('viewBox');
  let vbX = 0;
  let vbY = 0;
  let vbW = box.w;
  let vbH = box.h;
  if (vbAttr) {
    const p = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (p.length === 4 && p.every(Number.isFinite) && p[2] > 0 && p[3] > 0) {
      [vbX, vbY, vbW, vbH] = p;
    }
  }

  const { sx, sy, ox, oy } = computeSvgViewBoxTransform(
    box.x,
    box.y,
    box.w,
    box.h,
    vbX,
    vbY,
    vbW,
    vbH,
    svgEl.getAttribute('preserveAspectRatio'),
  );

  const baseSvgMatrix = typeof DOMMatrix === 'function' ? new DOMMatrix([sx, 0, 0, sy, ox, oy]) : null;
  const rootScreenCtm = (() => {
    try {
      return svgEl.getScreenCTM();
    } catch {
      return null;
    }
  })();

  const ops: VectorSvgPathOp[] = [];
  const shapes = Array.from(svgEl.querySelectorAll('path, rect, circle, ellipse, line, polygon, polyline'));
  const overflowVisible = csSvg.overflow === 'visible' && !svgEl.getAttribute('viewBox');

  for (const node of shapes) {
    const cs = win.getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;

    // Build exact local-to-page-px point mapper using SVG CTM when available
    let mapPt = (px: number, py: number) => ({ x: ox + px * sx, y: oy + py * sy });
    let strokeScale = (sx + sy) / 2;

    try {
      const nodeCtm = (node as SVGGraphicsElement).getScreenCTM?.();
      if (nodeCtm && rootScreenCtm && baseSvgMatrix) {
        const rel = rootScreenCtm.inverse().multiply(nodeCtm);
        mapPt = (px: number, py: number) => {
          const p = new DOMPoint(px, py).matrixTransform(rel);
          return { x: ox + p.x * sx, y: oy + p.y * sy };
        };
        strokeScale = (Math.hypot(rel.a, rel.b) || 1) * ((sx + sy) / 2);
      }
    } catch {
      // Fallback to viewBox mapPt above
    }

    const nodeTag = node.tagName.toLowerCase();
    let commands: PdfPathCmd[] = [];

    if (nodeTag === 'path') {
      const d = node.getAttribute('d') ?? '';
      if (d) commands = parseSvgPathToCommands(d, mapPt);
    } else if (nodeTag === 'rect') {
      const x = parseFloat(node.getAttribute('x') ?? '0') || 0;
      const y = parseFloat(node.getAttribute('y') ?? '0') || 0;
      const w = parseFloat(node.getAttribute('width') ?? '0') || 0;
      const h = parseFloat(node.getAttribute('height') ?? '0') || 0;
      const rxAttr = node.getAttribute('rx');
      const ryAttr = node.getAttribute('ry');
      const rx = rxAttr !== null ? parseFloat(rxAttr) || 0 : ryAttr !== null ? parseFloat(ryAttr) || 0 : 0;
      const ry = ryAttr !== null ? parseFloat(ryAttr) || 0 : rx;
      if (w > 0 && h > 0) commands = roundedRectCommands(x, y, w, h, rx, ry, mapPt);
    } else if (nodeTag === 'circle') {
      const cx = parseFloat(node.getAttribute('cx') ?? '0') || 0;
      const cy = parseFloat(node.getAttribute('cy') ?? '0') || 0;
      const r = parseFloat(node.getAttribute('r') ?? '0') || 0;
      if (r > 0) commands = ellipseCommands(cx, cy, r, r, mapPt);
    } else if (nodeTag === 'ellipse') {
      const cx = parseFloat(node.getAttribute('cx') ?? '0') || 0;
      const cy = parseFloat(node.getAttribute('cy') ?? '0') || 0;
      const rx = parseFloat(node.getAttribute('rx') ?? '0') || 0;
      const ry = parseFloat(node.getAttribute('ry') ?? '0') || 0;
      if (rx > 0 && ry > 0) commands = ellipseCommands(cx, cy, rx, ry, mapPt);
    } else if (nodeTag === 'line') {
      const p1 = mapPt(parseFloat(node.getAttribute('x1') ?? '0') || 0, parseFloat(node.getAttribute('y1') ?? '0') || 0);
      const p2 = mapPt(parseFloat(node.getAttribute('x2') ?? '0') || 0, parseFloat(node.getAttribute('y2') ?? '0') || 0);
      commands = [{ cmd: 'm', ...p1 }, { cmd: 'l', ...p2 }];
    } else if (nodeTag === 'polygon' || nodeTag === 'polyline') {
      const nums = (node.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const pt = mapPt(nums[i], nums[i + 1]);
        commands.push(i === 0 ? { cmd: 'm', ...pt } : { cmd: 'l', ...pt });
      }
      if (nodeTag === 'polygon' && commands.length > 1) commands.push({ cmd: 'h' });
    }

    if (!commands.length) continue;

    const nodeColor = parseCssColor(cs.color) ?? currentColor;
    const fillAttr = cs.fill && cs.fill !== 'none' ? cs.fill : node.getAttribute('fill');
    const strokeAttr = cs.stroke && cs.stroke !== 'none' ? cs.stroke : node.getAttribute('stroke');

    const groupOpacity = getAccumulatedSvgAncestorOpacity(node, svgEl, win);
    const localOpacity = Math.min(1, Math.max(0, Number.isNaN(parseFloat(cs.opacity)) ? 1 : parseFloat(cs.opacity)));
    const fillOpacity = Math.min(1, Math.max(0, Number.isNaN(parseFloat(cs.fillOpacity)) ? 1 : parseFloat(cs.fillOpacity)));
    const strokeOpacity = Math.min(1, Math.max(0, Number.isNaN(parseFloat(cs.strokeOpacity)) ? 1 : parseFloat(cs.strokeOpacity)));
    const shapeAlpha = accumulatedOpacity * groupOpacity * localOpacity;

    const rawFill = parseSvgPaintColor(fillAttr, nodeColor);
    const rawStroke = parseSvgPaintColor(strokeAttr, nodeColor);
    const fill = rawFill ? compositeColor(rawFill, effectiveBg, Math.min(1, shapeAlpha * fillOpacity)) : undefined;
    const stroke = rawStroke ? compositeColor(rawStroke, effectiveBg, Math.min(1, shapeAlpha * strokeOpacity)) : undefined;
    if (!fill && !stroke) continue;

    const sw = (parseFloat(cs.strokeWidth) || parseFloat(node.getAttribute('stroke-width') ?? '1') || 1) * strokeScale;
    const capRaw = (cs.strokeLinecap || node.getAttribute('stroke-linecap') || 'butt') as 'butt' | 'round' | 'square';
    const joinRaw = (cs.strokeLinejoin || node.getAttribute('stroke-linejoin') || 'miter') as 'miter' | 'round' | 'bevel';
    const fillRule = cs.fillRule || node.getAttribute('fill-rule') || 'nonzero';
    const strokeDashArrayPx = parseDashArray(
      cs.strokeDasharray !== 'none' ? cs.strokeDasharray : node.getAttribute('stroke-dasharray'),
      strokeScale,
    );

    ops.push({
      kind: 'svg-path',
      z: nextZ() + 50,
      commands,
      fill,
      stroke,
      strokeWidthPx: sw,
      strokeLinecap: capRaw,
      strokeLinejoin: joinRaw,
      strokeDashArrayPx,
      evenOdd: fillRule === 'evenodd',
      clipRect: overflowVisible ? options?.clipRect : svgClip,
    });
  }

  return ops;
}

// ---------------------------------------------------------------------------
// Raster helpers (complex SVG, <img>, CSS background-image: url(...))
// ---------------------------------------------------------------------------
async function rasterizeSvgToImageOp(
  svgEl: SVGSVGElement,
  box: { x: number; y: number; w: number; h: number },
  csSvg: CSSStyleDeclaration,
  _bgColor: RgbColor,
  accumulatedOpacity: number,
  z: number,
  clipRect?: ClipRectPx,
  transform?: { matrix: [number, number, number, number, number, number]; originX: number; originY: number },
  onWarning?: (message: string) => void,
): Promise<VectorImageOp | null> {
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Force exact floating-point pixel dimensions & block display so inline baseline descenders
    // and integer rounding drift never distort chart proportions or add spurious whitespace
    const exactW = Math.max(1, box.w);
    const exactH = Math.max(1, box.h);
    clone.setAttribute('width', exactW.toFixed(2));
    clone.setAttribute('height', exactH.toFixed(2));
    if (!clone.getAttribute('preserveAspectRatio') && clone.getAttribute('viewBox')) {
      clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }
    clone.style.display = 'block';
    clone.style.verticalAlign = 'top';
    clone.style.transform = 'none';
    clone.style.opacity = '1';
    clone.style.margin = '0';
    clone.style.width = `${exactW.toFixed(2)}px`;
    clone.style.height = `${exactH.toFixed(2)}px`;
    // Inline computed font family/color so <text> inside standalone SVG matches page rendering
    if (!clone.style.fontFamily) {
      clone.style.fontFamily =
        `${csSvg.fontFamily || 'sans-serif'}, "Noto Sans", "Noto Sans Tamil", "Noto Sans Devanagari", "DejaVu Sans", sans-serif`;
    }
    if (!clone.style.color && csSvg.color) clone.style.color = csSvg.color;

    const serialized = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadImage(url);
      if (!img) {
        onWarning?.(`Failed to rasterize inline <svg> (${Math.round(box.w)}×${Math.round(box.h)}px).`);
        return null;
      }
      // Uniform DPR scaling across both axes so wide SVGs never get clamped unevenly
      const scale = Math.min(3, 4096 / Math.max(exactW, exactH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.round(exactW * scale));
      canvas.height = Math.max(2, Math.round(exactH * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        onWarning?.('Canvas 2D context unavailable for inline <svg> rasterization.');
        return null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const compressed = await canvasToFlateRgba(canvas);
      if (!compressed) {
        onWarning?.('Could not compress rasterized inline <svg> stream.');
        return null;
      }

      return {
        kind: 'image',
        z,
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        rgbFlateBytes: compressed.rgbFlateBytes,
        alphaFlateBytes: compressed.alphaFlateBytes,
        pixelWidth: compressed.pixelWidth,
        pixelHeight: compressed.pixelHeight,
        opacity: accumulatedOpacity < 0.995 ? accumulatedOpacity : undefined,
        clipRect,
        transform,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (err) {
    onWarning?.(`Inline <svg> rasterization error: ${err instanceof Error ? err.message : 'unknown error'}`);
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function drawImageToOp(
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  bgColor: RgbColor,
  z: number,
  objectFit: 'contain' | 'cover' | 'fill' = 'contain',
  radii?: CornerRadiiPx,
): VectorImageOp | null {
  try {
    const natW = img.naturalWidth || Math.round(w);
    const natH = img.naturalHeight || Math.round(h);
    if (natW <= 0 || natH <= 0 || w < 1 || h < 1) return null;

    const scale = 3; // crisp 3x logo resolution
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(w * scale));
    canvas.height = Math.max(2, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = rgbToCss(bgColor);
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let dx = 0;
    let dy = 0;
    let dw = canvas.width;
    let dh = canvas.height;

    if (objectFit === 'contain') {
      const s = Math.min(canvas.width / natW, canvas.height / natH);
      dw = natW * s;
      dh = natH * s;
      dx = (canvas.width - dw) / 2;
      dy = (canvas.height - dh) / 2;
    } else if (objectFit === 'cover') {
      const s = Math.max(canvas.width / natW, canvas.height / natH);
      dw = natW * s;
      dh = natH * s;
      dx = (canvas.width - dw) / 2;
      dy = (canvas.height - dh) / 2;
    }

    ctx.drawImage(img, dx, dy, dw, dh);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    if (!dataUrl.startsWith('data:image/jpeg')) return null;

    return {
      kind: 'image',
      z,
      x,
      y,
      w,
      h,
      jpegBytes: dataUrlToBytes(dataUrl),
      pixelWidth: canvas.width,
      pixelHeight: canvas.height,
      radii,
    };
  } catch {
    // Gracefully skip CORS-tainted external images without breaking PDF export
    return null;
  }
}

export async function extractImgOp(
  imgEl: HTMLImageElement,
  cs: CSSStyleDeclaration,
  effectiveBg: RgbColor,
  z: number,
  radii: CornerRadiiPx,
  options?: {
    opacity?: number;
    clipRect?: ClipRectPx;
    onWarning?: (message: string) => void;
    transform?: { matrix: [number, number, number, number, number, number]; originX: number; originY: number };
  },
): Promise<VectorImageOp | null> {
  const rect = imgEl.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  const src = imgEl.currentSrc || imgEl.getAttribute('src') || '';
  if (!src) {
    options?.onWarning?.('<img> element has an empty src attribute.');
    return null;
  }

  const fit: 'contain' | 'cover' | 'fill' =
    cs.objectFit === 'cover' ? 'cover' : cs.objectFit === 'fill' ? 'fill' : 'contain';

  const decorate = (op: VectorImageOp | null): VectorImageOp | null => {
    if (!op) return null;
    if (options?.opacity !== undefined && options.opacity < 0.995) op.opacity = options.opacity;
    if (options?.clipRect) op.clipRect = options.clipRect;
    if (options?.transform) op.transform = options.transform;
    return op;
  };

  if (imgEl.complete && imgEl.naturalWidth > 0) {
    const direct = drawImageToOp(imgEl, rect.left, rect.top, rect.width, rect.height, effectiveBg, z, fit, radii);
    if (direct) return decorate(direct);
  }

  const reloaded = await loadImage(src);
  if (!reloaded) {
    options?.onWarning?.(`Failed to embed image (CORS or load error): ${src.slice(0, 72)}`);
    return null;
  }
  const op = drawImageToOp(reloaded, rect.left, rect.top, rect.width, rect.height, effectiveBg, z, fit, radii);
  if (!op) {
    options?.onWarning?.(`Image could not be drawn to canvas (likely CORS-tainted): ${src.slice(0, 72)}`);
    return null;
  }
  return decorate(op);
}

export async function extractCssBgImageOp(
  bgImageValue: string,
  rect: DOMRect,
  cs: CSSStyleDeclaration,
  effectiveBg: RgbColor,
  z: number,
  radii: CornerRadiiPx,
  options?: {
    opacity?: number;
    clipRect?: ClipRectPx;
    onWarning?: (message: string) => void;
  },
): Promise<VectorImageOp | null> {
  const match = bgImageValue.match(/url\(\s*["']?([^"')]+)["']?\s*\)/i);
  if (!match || !match[1]) return null;
  const img = await loadImage(match[1]);
  if (!img) {
    options?.onWarning?.(`Failed to load CSS background-image: ${match[1].slice(0, 72)}`);
    return null;
  }
  const fit: 'contain' | 'cover' | 'fill' = cs.backgroundSize === 'cover' ? 'cover' : 'contain';
  const op = drawImageToOp(img, rect.left, rect.top, rect.width, rect.height, effectiveBg, z, fit, radii);
  if (!op) {
    options?.onWarning?.(`CSS background-image could not be rasterized (likely CORS-tainted): ${match[1].slice(0, 72)}`);
    return null;
  }
  if (options?.opacity !== undefined && options.opacity < 0.995) op.opacity = options.opacity;
  if (options?.clipRect) op.clipRect = options.clipRect;
  return op;
}
