import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { TreeNodeLite } from 'lib/tree/types';

import { brilliantGlyph } from '../src/noSweatBrilliants';
import { mergeReviewData } from '../src/util';
const game = JSON.parse(
  readFileSync(new URL('./fixtures/noSweat/stockfish18-fast.json', import.meta.url), 'utf8'),
).runs.find((g: any) => g.name === 'opera-1858');
const nodes = [
  { ply: 18, fen: game.positions[18], id: '', children: [] },
  { ply: 19, fen: game.positions[19], id: 'ab', uci: game.moves[18], children: [] },
];
test('native tree merge preserves imported judgments instead of adding a conflicting computed brilliant', () => {
  const into = { ...nodes[1], glyphs: [{ id: 2, symbol: '?', name: 'Mistake' }] } as TreeNodeLite;
  const from = { ...nodes[1], glyphs: [brilliantGlyph()] } as TreeNodeLite;
  mergeReviewData(into, from);
  assert.equal(into.glyphs?.length, 1);
  assert.equal(into.glyphs?.[0].id, 2);
  const clean = { ...nodes[1] } as TreeNodeLite;
  mergeReviewData(clean, from);
  assert.equal(clean.glyphs?.[0].source, 'mute-chess-brilliant-v8');
});

test('every computed policy generation protects manual and native judgments', () => {
  for (const source of [
    'mobile-maia-brilliant-v1',
    'mute-chess-brilliant-v1',
    'mute-chess-brilliant-v2',
    'mute-chess-brilliant-v3',
    'mute-chess-brilliant-v4',
    'mute-chess-brilliant-v5',
    'mute-chess-brilliant-v8',
  ]) {
    const into = { ...nodes[1], glyphs: [{ id: 2, symbol: '?', name: 'Manual mistake' }] } as TreeNodeLite;
    const from = { ...nodes[1], glyphs: [{ ...brilliantGlyph(), source }] } as TreeNodeLite;
    mergeReviewData(into, from);
    assert.deepEqual(
      into.glyphs?.map(glyph => glyph.id),
      [2],
      source,
    );
  }
});
