// Geometry adapted from CSSLab/maia-platform-frontend (GPL-3.0),
// 50083f295d7043b54eeaa2f53f459b1c5aee9937: movesByRatingLayout.ts.
// Native adaptation: retain gaps and fit labels into the existing compact frame.
export interface ChartLine {
  uci: string;
  name: string;
  values: (number | undefined)[];
}
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface ChartLabel {
  uci: string;
  text: string;
  x: number;
  y: number;
  px: number;
  py: number;
  anchor: 'start' | 'middle' | 'end';
  size: number;
}

export const standardDomains = [0.2, 0.4, 0.6, 0.8, 1] as const;
export function chartTicks(domain: number, height: number): number[] {
  const parts = height < 200 ? 2 : domain === 0.6 ? 3 : 4;
  return Array.from({ length: parts + 1 }, (_, i) => (i * domain) / parts);
}

export function chartLabels(
  lines: ChartLine[],
  index: number | undefined,
  width: number,
  height: number,
  x: (index: number) => number,
  y: (p: number) => number,
  share: (p: number) => string,
): { endpoints: ChartLabel[]; peaks: ChartLabel[]; shares: ChartLabel[] } {
  const last = 20;
  const top = height < 200 ? 19 : 25;
  const bottom = height - 23;
  const size = height < 200 ? 10 : 12;
  const gap = size + 3;
  const textWidth = (text: string) => text.length * size * 0.64 + 4;
  const placed: Box[] = [];
  const overlaps = (box: Box) =>
    placed.some(
      p =>
        p.left < box.right + 2 && box.left < p.right + 2 && p.top < box.bottom + 1 && box.top < p.bottom + 1,
    );
  const lineAt = (line: ChartLine, px: number): number | undefined => {
    const t = Math.max(0, Math.min(last, ((px - x(0)) / (x(last) - x(0))) * last));
    const i = Math.min(last - 1, Math.floor(t));
    const a = line.values[i];
    const b = line.values[i + 1];
    return a === undefined || b === undefined ? undefined : y(a + (t - i) * (b - a));
  };
  const clear = (box: Box, own: ChartLine) => {
    for (const line of lines)
      for (let px = box.left; px <= box.right; px += 2) {
        if (px < x(0) || px > x(last)) continue;
        const py = lineAt(line, px);
        if (py !== undefined && py > box.top - 2 && py < box.bottom + 2) return false;
      }
    const cx = Math.max(x(0), Math.min(x(last), (box.left + box.right) / 2));
    const ownY = lineAt(own, cx);
    if (ownY !== undefined)
      for (const line of lines) {
        if (line === own) continue;
        const py = lineAt(line, cx);
        if (py !== undefined && py > Math.min(box.bottom, ownY) - 1 && py < Math.max(box.top, ownY) + 1)
          return false;
      }
    return true;
  };
  const endpoints: ChartLabel[] = lines
    .flatMap(line =>
      line.values[last] === undefined
        ? []
        : [
            {
              uci: line.uci,
              text: line.name,
              x: x(last) + 8,
              y: y(line.values[last]),
              px: x(last),
              py: y(line.values[last]),
              anchor: 'start' as const,
              size,
            },
          ],
    )
    .sort((a, b) => a.y - b.y || a.uci.localeCompare(b.uci));
  // All six/eight names fit vertically; never invent a missing final sample.
  endpoints.forEach((label, i) => {
    label.y = Math.max(label.y, i ? endpoints[i - 1].y + gap : top);
  });
  for (let i = endpoints.length - 1; i >= 0; i--) {
    const label = endpoints[i];
    label.y = Math.min(label.y, i === endpoints.length - 1 ? bottom : endpoints[i + 1].y - gap);
    label.size = Math.min(size, (width - label.x - 2) / Math.max(1, label.text.length * 0.64));
    placed.push({ left: label.x, right: width, top: label.y - gap / 2, bottom: label.y + gap / 2 });
  }
  const peaks: ChartLabel[] = [];
  const shares: ChartLabel[] = [];
  const place = (line: ChartLine, text: string, px: number, py: number, peak: boolean) => {
    const tw = textWidth(text);
    const sides = index === last ? [-1] : index !== undefined && index > 10 ? [-1, 1] : [1, -1];
    for (const dy of peak ? [-size] : [0, -gap, -2 * gap])
      for (const side of peak ? [0] : sides) {
        const cx = peak ? Math.max(x(0) + tw / 2, Math.min(x(last) - tw / 2, px)) : px + side * (8 + tw / 2);
        const cy = py + dy;
        const box = { left: cx - tw / 2, right: cx + tw / 2, top: cy - gap / 2, bottom: cy + gap / 2 };
        if (
          box.left < x(0) - 2 ||
          box.right > width - 2 ||
          box.top < 2 ||
          box.bottom > bottom ||
          overlaps(box) ||
          !clear(box, line)
        )
          continue;
        placed.push(box);
        return { uci: line.uci, text, x: cx, y: cy, px, py, anchor: 'middle' as const, size };
      }
    return undefined;
  };
  for (const line of lines) {
    // Strong interior peak: at least eight percentage points / 25% above both ends.
    if (line.values.some(p => p === undefined)) continue;
    const values = line.values as number[];
    const peak = Math.max(...values);
    const i = values.indexOf(peak);
    if (i < 2 || i > last - 2 || peak - Math.max(values[0], values[last]) < Math.max(0.08, peak * 0.25))
      continue;
    for (const offset of [0, -1, 1, -2, 2]) {
      const k = i + offset;
      if (k <= 0 || k >= last || values[k] < peak * 0.8) continue;
      const label = place(line, line.name, x(k), y(values[k]), true);
      if (label) {
        peaks.push(label);
        break;
      }
    }
  }
  if (index !== undefined)
    for (const line of lines) {
      const p = line.values[index];
      if (p === undefined) continue;
      const label = place(line, share(p), x(index), y(p), false);
      if (label) shares.push(label);
    }
  return { endpoints, peaks, shares };
}

// Maia's percentage precision; Intl retains the native locale's decimal/percent notation.
export function chartShareText(probability: number, locale = 'en-US'): string {
  const percent = probability * 100;
  const small = percent < 0.05;
  const whole = percent >= 9.95;
  const value = small ? 0.001 : whole ? Math.round(percent) / 100 : probability;
  return (
    (small ? '<' : '') +
    new Intl.NumberFormat(locale, {
      style: 'percent',
      minimumFractionDigits: whole ? 0 : 1,
      maximumFractionDigits: whole ? 0 : 1,
    }).format(value)
  );
}

export const nestedWidths: number[] = [4, 3, 2.25, 1.75, 1.5, 1.25];

// Maia's same-hue label lightening toward 4.5:1 against the chart panel.
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const rgbOf = (hex: string) => {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map(c => c + c)
          .join('')
      : h;
  return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
};
const luminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};
const toOklab = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const fromOklab = ([L, a, b]: number[]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    rgb
      .map(c =>
        Math.round(Math.min(1, Math.max(0, fromLinear(c))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
};
export const nameColor = (hex: string, panel: string): string => {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return hex;
  let lab = toOklab(hex);
  let c = hex;
  for (let k = 0; k < 20 && contrast(c, panel) < 4.5; k++) {
    lab = [lab[0] + 0.03, lab[1] * 0.97, lab[2] * 0.97];
    c = fromOklab(lab);
  }
  return c;
};
