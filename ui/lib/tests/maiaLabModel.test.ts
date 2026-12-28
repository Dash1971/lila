import assert from 'node:assert/strict';
import { test } from 'node:test';

import { legalUcis } from '../src/nosweat/core';
import { labEnglish, labText } from '../src/nosweat/maiaLabI18n';
import {
  describeLabPosition,
  labMoves,
  labProbability,
  labQualities,
  type MaiaLabSnapshot,
} from '../src/nosweat/maiaLabModel';
import { chartMoves, ratingSamples } from '../src/nosweat/ratingChart';

const fen = '5rk1/3Q1p2/6p1/P5r1/R1q1n3/7B/7P/5R1K b - - 0 1';
function fixture(): MaiaLabSnapshot {
  const legal = legalUcis(fen);
  return {
    key: 'position-and-model-context',
    fen,
    orientation: 'black',
    model: 'Maia-3 5M',
    history: true,
    rating: 2600,
    busy: false,
    failed: false,
    byRating: new Map(
      ratingSamples.map(rating => [
        rating,
        legal.map(uci => ({
          uci,
          probability:
            uci === 'c4e2'
              ? 0.544
              : uci === 'c4f1'
                ? 0.022
                : uci === 'c4c2'
                  ? 0.144
                  : 0.29 / (legal.length - 3),
        })),
      ]),
    ),
    scores: new Map(
      legal.map(uci => [
        uci,
        {
          depth: 12,
          score: uci === 'c4f1' ? { mate: -2 } : { cp: uci === 'c4c2' ? -568 : uci === 'c4e2' ? -86 : 100 },
        },
      ]),
    ),
  };
}
test('Lab shares the automatic compact candidates, retaining rare engine answers and raw probabilities', () => {
  const data = fixture();
  const moves = labMoves(data);
  assert.deepEqual(
    moves,
    chartMoves(data.byRating, [], ['c4f1'], uci => labQualities(data).get(uci)?.quality === 'blunder'),
  );
  assert.deepEqual(moves, ['c4f1', 'c4e2']);
  assert.ok(moves.every(uci => legalUcis(fen).includes(uci)));
  data.rating = 600;
  assert.deepEqual(labMoves(data), moves, 'moving the slider does not change the candidate set');
  assert.equal(labProbability(data, 2600, 'c4f1'), 0.022);
  data.byRating.delete(1200);
  assert.equal(labProbability(data, 1200, 'c4f1'), undefined);
  assert.equal(labProbability(data, 2600, 'a1a2'), 0);
});
test('descriptions require every sampled rating, complete legal scores, and depth 12', () => {
  const data = fixture();
  assert.ok(describeLabPosition(data).some(p => p.key === 'LabTreacherous'));
  assert.ok(
    describeLabPosition(data)
      .find(p => p.key === 'LabOverwhelming')
      ?.moves?.includes('c4f1'),
  );
  data.byRating.delete(2600);
  assert.equal(describeLabPosition(data)[0].key, 'LabDescriptionPending');
  const partial = fixture();
  partial.scores.delete('c4f1');
  assert.equal(describeLabPosition(partial)[0].key, 'LabDescriptionPending');
  const shallow = fixture();
  shallow.scores.get('c4f1')!.depth = 10;
  assert.equal(describeLabPosition(shallow)[0].key, 'LabDescriptionPending');
  shallow.failed = true;
  assert.equal(describeLabPosition(shallow)[0].key, 'LabUnavailable');
});
test('upper rating levels change findability; missing samples cannot become zero', () => {
  const data = fixture();
  for (const rating of ratingSamples)
    if (rating >= 1500)
      data.byRating.set(rating, [
        { uci: 'c4f1', probability: 0.95 },
        { uci: 'c4e2', probability: 0.05 },
      ]);
  assert.equal(describeLabPosition(data).at(-1)?.key, 'LabMixed');
  for (const rating of ratingSamples) data.byRating.set(rating, [{ uci: 'c4f1', probability: 1 }]);
  assert.equal(describeLabPosition(data).at(-1)?.key, 'LabIntuitive');
});
test('malformed and illegal scores remain unknown and cannot yield a narrative', () => {
  const data = fixture();
  data.scores.set('a1a2', { depth: 99, score: { cp: -99999 } });
  data.scores.set('c4f1', { depth: 12, score: { mate: NaN } });
  assert.ok(!labQualities(data).has('a1a2'));
  assert.ok(!labQualities(data).has('c4f1'));
  assert.equal(describeLabPosition(data)[0].key, 'LabDescriptionPending');
});
test('terminal positions do not request a move or invent an outcome', () => {
  const data = fixture();
  data.fen = '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1';
  assert.deepEqual(labMoves(data), []);
  assert.deepEqual(describeLabPosition(data), [{ key: 'LabTerminal' }]);
});
test('catalog formatting supports native functions, argument reordering and escaped text as text', () => {
  const old = globalThis.i18n;
  Object.defineProperty(globalThis, 'i18n', {
    configurable: true,
    value: { site: { muteLabPair: (a: string, b: string) => `${b} / ${a}`, muteLabSelected: '選択：%s' } },
  });
  assert.equal(labText('LabPair', 'Qe2', 'Qc2'), 'Qc2 / Qe2');
  assert.equal(labText('LabSelected', '<img>'), '選択：<img>');
  assert.equal(labText('LabProgress', 5, 21), 'Rating samples: 5 / 21');
  Object.defineProperty(globalThis, 'i18n', { configurable: true, value: old });
  assert.ok(Object.keys(labEnglish).length > 40);
});

test('optional six/eight reserve strong roots and the puzzle solution, then favor popular blunders across ratings', () => {
  const data = fixture();
  const best = ['c4f1', 'c4c2', 'f8d8'];
  assert.ok(best.every(uci => legalUcis(fen).includes(uci)));
  data.scores.set('f8d8', { depth: 18, score: { cp: -400 } });
  const other = legalUcis(fen).filter(uci => !best.includes(uci) && uci !== 'c4e2');
  const [solution, lowerRatingFavorite, secondBlunder] = other;
  data.puzzleSolution = solution;
  for (const r of ratingSamples)
    data.byRating.set(
      r,
      legalUcis(fen).map(uci => ({
        uci,
        probability:
          uci === 'c4e2'
            ? 0.4
            : uci === solution
              ? 0.00001
              : uci === lowerRatingFavorite
                ? r === 600
                  ? 0.3
                  : 0.002
                : uci === secondBlunder
                  ? 0.25
                  : 0.001,
      })),
    );
  const before = JSON.stringify([...data.byRating]);
  const six = labMoves(data, 6);
  const eight = labMoves(data, 8);
  assert.equal(six.length, 6);
  assert.equal(eight.length, 8);
  assert.equal(new Set(eight).size, 8);
  assert.deepEqual(six, eight.slice(0, 6));
  for (const uci of [...best, solution, 'c4e2', lowerRatingFavorite]) assert.ok(six.includes(uci), uci);
  assert.ok(eight.includes(secondBlunder));
  assert.ok(!six.includes(secondBlunder));
  data.rating = 600;
  assert.deepEqual(labMoves(data, 6), six);
  assert.equal(JSON.stringify([...data.byRating]), before, 'raw policies are unchanged');
  data.puzzleSolution = 'a1a2';
  assert.ok(!labMoves(data, 8).includes('a1a2'));
});

test('optional candidates normalize native castling and keep legal underpromotions', () => {
  const data = fixture();
  data.fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  data.scores.clear();
  data.byRating.clear();
  data.puzzleSolution = 'e1h1';
  assert.deepEqual(labMoves(data, 6), ['e1g1']);
  data.fen = '7k/8/8/8/8/K7/1p6/8 b - - 0 1';
  data.puzzleSolution = 'b2b1n';
  assert.deepEqual(labMoves(data, 8), ['b2b1n']);
  data.fen = '7k/6Q1/5K2/8/8/8/8/8 b - - 0 1';
  assert.deepEqual(labMoves(data, 8), []);
});

test('drill review keeps the actual move alongside the engine best in all Lab views', () => {
  const data = fixture();
  const rare = legalUcis(fen).find(uci => !labMoves(data, 8).includes(uci))!;
  assert.ok(rare);
  data.drillMove = rare;
  for (const count of ['auto', 6, 8] as const) {
    const moves = labMoves(data, count);
    assert.ok(moves.includes(rare) && moves.includes('c4f1'));
    assert.ok(moves.length <= (count === 'auto' ? 6 : count));
  }
  data.drillMove = 'a1a8';
  assert.deepEqual(labMoves(data), labMoves(fixture()));
});
