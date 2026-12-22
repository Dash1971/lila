import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buckets, cycle, drillEntry, lineFromText, pool, type Endgames, type Preset } from '../src/drillSets';
import { advance, drillOutcome, initial, played } from '../src/openingBook';

const data: Endgames = JSON.parse(
  readFileSync(new URL('../../../public/nosweat/endgames.json', import.meta.url), 'utf8'),
);
const rook = { category: 'Rook Endgames', motif: 'RvR', traits: ['lucena', 'philidor'] };
const preset: Preset = {
  source: { kind: 'endgame', filter: rook },
  rating: 1600,
  side: 'white',
  length: null,
  replay: false,
};

test('Learn opens the requested trainer and analysis preserves the selected position', () => {
  assert.equal(drillEntry({ search: '?openings=1', hash: '' }).tab, 'Openings');
  assert.equal(drillEntry({ search: '?endgames=1', hash: '' }).tab, 'Endgames');
  const fen = 'r3k2r/ppp2ppp/8/8/3Pp3/8/PPP2PPP/R3K2R b KQkq d3 0 23';
  const entry = drillEntry({ search: '?openings=1', hash: '#fen=' + encodeURIComponent(fen) });
  assert.equal(entry.tab, 'Custom');
  assert.equal(lineFromText('', entry.fen).steps[0].fen, fen);
});

test('every endgame is legal and playable, and all motifs can be selected', () => {
  const all = new Set<string>();
  let count = 0;
  assert.equal(Object.keys(data).length, 5);
  for (const category of Object.keys(data)) {
    for (const motif of Object.keys(data[category])) {
      const f = { category, motif, traits: [] };
      const traits = buckets(data, f);
      for (const group of traits.values()) count += group.length;
      const positions = pool(data, { ...f, traits: [...traits.keys()] });
      assert.ok(positions.length);
      for (const fen of positions) {
        const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
        assert.equal(drillOutcome(pos, [{ ...initial, fen }], 0, null), undefined);
        all.add(fen);
      }
    }
  }
  assert.equal(count, 10877);
  assert.equal(all.size, 10876);
});

test('queue deduplicates overlapping sets, preserves settings and avoids repeating the last drill', () => {
  const custom: Preset = { ...preset, source: { kind: 'custom', name: 'Test', text: '1. e4' } };
  const rows = [
    preset,
    custom,
    { ...preset, source: { kind: 'endgame' as const, filter: { ...rook, traits: ['lucena'] } } },
  ];
  const order = cycle(rows, data, undefined, () => 0.999);
  assert.equal(order.length, 121);
  assert.equal(order.at(-1)?.preset, custom);
  assert.equal(new Set(order.map(x => x.fen)).size, 121);
  assert.notEqual(cycle(rows, data, order[0], () => 0.999)[0].fen, order[0].fen);
});

test('custom input retains starting turn and number, drops tags and branches, and round-trips', () => {
  const fen = '4k3/7p/8/8/8/8/6P1/4K3 b - - 2 23';
  const line = lineFromText(
    'Test',
    '[Event "Private"]\n[FEN "' + fen + '"]\n\n23... h5 {test} (23... h6) 24. g4! *',
  );
  assert.equal(line.moves, '23... h5 24. g4');
  assert.deepEqual(lineFromText('Test', line.id), line);
  assert.equal(lineFromText('', fen).steps.length, 1);
  assert.equal(lineFromText('', '1.e4 c5 2.Nf3').moves, '1. e4 c5 2. Nf3');
  for (const text of [
    '',
    'invalid',
    '1. e4 e5 garbage',
    '1. e4 e4',
    '8/8/8/8/8/8/8/8 w - -',
    '1.f3 e5 2.g4 Qh4#',
  ])
    assert.throws(() => lineFromText('', text));
});

test('pauses before the reply, extensions stay unlimited, and actual endings override the target', () => {
  const pos = Chess.default();
  const steps = [initial];
  for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'])
    steps.push(advance(pos, m));
  assert.equal(played(steps, 2, 'black'), 3);
  assert.equal(drillOutcome(pos, steps.slice(0, 5), 5, 5), 'target');
  assert.equal(drillOutcome(pos, steps.slice(0, 5), 6, null), undefined);
  assert.equal(drillOutcome(pos, steps, 4, 4), 'threefoldRepetition');
  for (const [fen, reason] of [
    ['7k/6Q1/6K1/8/8/8/8/8 b - - 0 1', 'checkmate'],
    ['7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 'stalemate'],
    ['7k/8/6K1/8/8/8/8/8 b - - 0 1', 'insufficientMaterial'],
    ['7k/8/6K1/8/8/8/8/4R3 b - - 100 54', 'fiftyMovesWithoutProgress'],
  ])
    assert.equal(
      drillOutcome(Chess.fromSetup(parseFen(fen).unwrap()).unwrap(), [{ ...initial, fen }], 5, 5),
      reason,
    );
});
