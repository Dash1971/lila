import type { Glyph, TreeNodeBase } from 'lib/tree/types';

import { muteBrilliantSource } from './noSweatClassify';

export const brilliantSource = muteBrilliantSource;
export const mainlineKey = (nodes: TreeNodeBase[]): string =>
  JSON.stringify(nodes.map(n => [n.ply, n.fen, n.uci]));
export const hasQualityGlyph = (node: TreeNodeBase): boolean =>
  !!node.glyphs?.some(g => g.id >= 1 && g.id <= 6);
export const brilliantGlyph = (): Glyph => ({
  id: 3,
  symbol: '!!',
  name: 'Brilliant',
  comp: true,
  source: brilliantSource,
});
