import type { Glyph } from '@/tree/types';

import { muteText } from './i18n';

export const bookSource = 'mute-chess-book-v1';
export const bookLabel = (): string => muteText('Book', 'Book');
export function bookCountLabel(color: Color, count: number): string {
  const text =
    typeof i18n !== 'undefined' ? (i18n.site as unknown as Record<string, unknown>).muteBookCount : undefined;
  const side = typeof i18n !== 'undefined' ? i18n.site[color] : color;
  return typeof text === 'function' ? text(side, count) : `${bookLabel()}: ${count} · ${side}`;
}
export const bookHelp = (): string => muteText('BookHelp', 'A known opening theory move.');

// Display-only: never insert this synthetic glyph into a tree or PGN NAG list.
export const bookGlyph = (): Glyph => ({
  id: 0,
  symbol: 'book',
  name: bookLabel(),
  comp: true,
  source: bookSource,
});
export const isBookGlyph = (glyph: Glyph): boolean => glyph.source === bookSource;
export const bookGlyphs = (glyphs: Glyph[]): Glyph[] => [
  bookGlyph(),
  ...glyphs.filter(g => g.id < 1 || g.id > 6),
];

// Same size and stack geometry as native Chessground annotation circles.
export function bookSvg(stackedNumber: number): string {
  const x = 71 - (stackedNumber % 4) * 28;
  return `<g transform="matrix(.4 0 0 .4 ${x} -12)"><circle cx="50" cy="50" r="50" fill="#78664c"/><path d="M50 29C40 23 29 23 18 27v45c11-4 22-4 32 2 10-6 21-6 32-2V27c-11-4-22-4-32 2Zm0 0v45" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round"/></g>`;
}
