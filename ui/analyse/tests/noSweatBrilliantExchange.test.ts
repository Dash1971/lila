import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  evaluateBrilliantExchange,
  exchangeFeatures,
  exchangeModel,
  exchangeScore,
} from '../src/noSweatBrilliantExchange';
import {
  classify,
  annotation,
  isSacrifice,
  accuracy,
  normalized,
  muteBrilliantSource,
  type ClassificationInput,
} from '../src/noSweatClassify';
import { position } from '../src/noSweatCore';

interface Case {
  key: string;
  san: string;
  expected: boolean;
  score: number;
  fenPrev: string | null;
  evidence: {
    before: { uci: string; cp: number }[];
    after: { cp: number; reply?: string };
  };
  features: Record<string, number>;
  input: ClassificationInput;
}
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/noSweat/brilliant-v8.json', import.meta.url), 'utf8'),
);
const cases: Case[] = fixture.cases;

test('the installed model is the published artifact and reproduces the reference features and scores', () => {
  assert.equal(
    createHash('sha256')
      .update(readFileSync(new URL('../src/noSweatBrilliantExchangeModel.json', import.meta.url)))
      .digest('hex'),
    fixture.model_sha256,
  );
  assert.equal(exchangeModel.cutoff, fixture.cutoff);
  for (const c of cases) {
    const before = c.input.positions[c.input.positions.length - 2];
    const features = exchangeFeatures(c.fenPrev ?? undefined, before, c.input.move, c.evidence);
    assert.ok(features, `${c.key} ${c.san} is a sacrifice candidate`);
    for (const name of exchangeModel.features)
      assert.ok(
        Math.abs(features[name] - c.features[name]) < 1e-6,
        `${c.key} ${c.san} ${name}: ${features[name]} vs ${c.features[name]}`,
      );
    assert.ok(Math.abs(exchangeScore(features) - c.score) < 1e-9, `${c.key} score`);
  }
});

test('the review window decides Brilliant from one completed window and leaves other judgments alone', () => {
  for (const c of cases) {
    const result = classify(c.input);
    const n = c.input.reviews.length;
    const before = c.input.reviews[n - 2].current;
    const after = c.input.reviews[n - 1].current;
    const color = position(c.input.positions[n - 2]).turn;
    const ec = annotation(
      c.input.reviews[n - 3]?.current.lines[0],
      before,
      after.lines[0],
      color,
      c.input.move,
      isSacrifice(c.input.positions[n - 2], c.input.positions[n - 1]),
    );
    assert.equal(result.symbol === '!!', c.expected, `${c.key} ${c.san}`);
    assert.equal(result.version, muteBrilliantSource);
    assert.equal(
      result.accuracy,
      accuracy(before.lines[0], after.lines[0], color),
      'native score meaning is independent of Brilliant eligibility',
    );
    assert.equal(
      result.cpLoss,
      Math.max(0, normalized(before.lines[0], color) - normalized(after.lines[0], color)),
    );
    assert.equal(
      result.symbol,
      c.expected ? '!!' : ec === '!!' ? (normalized(after.lines[0], color) > -200 ? '!?' : '') : ec,
      `${c.key}: only OBF can replace the EC mark`,
    );
    const reviews = c.input.reviews;
    const decision = evaluateBrilliantExchange(
      c.input.positions,
      reviews[reviews.length - 2].current.lines,
      reviews[reviews.length - 1].current.lines,
      c.input.move,
    );
    assert.equal(decision.brilliant, c.expected);
  }
  assert.ok(cases.filter(c => c.expected).length >= 30 && cases.filter(c => !c.expected).length >= 30);
});

test('the owner examples are recorded honestly', () => {
  const legal = cases.find(c => c.key === 'owner:tjxdTRho:11')!;
  assert.equal(legal.san, 'Ne5');
  assert.equal(classify(legal.input).symbol, '!!', "the Legal's Mate queen offer is now awarded");
  const gift = cases.find(c => c.key === 'owner:bJPg3bse:24')!;
  assert.equal(gift.san, 'Bxh2+');
  assert.notEqual(classify(gift.input).symbol, '!!', 'the Greek Gift remains a disclosed miss');
});

test('moves that leave nothing capturable are never candidates, and bad input cannot award', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const after = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const quiet = evaluateBrilliantExchange(
    [start, after],
    [
      { cp: 30, moves: ['e2e4'] },
      { cp: 25, moves: ['d2d4'] },
    ],
    [{ cp: 30, moves: ['e7e5'] }],
    'e2e4',
  );
  assert.deepEqual(quiet, { candidate: false, score: 0, brilliant: false });
  assert.equal(
    evaluateBrilliantExchange([start, after], [], [{ cp: 0, moves: [] }], 'e2e4').brilliant,
    false,
  );
  const broken = {
    ...cases.find(c => c.expected)!.input,
    positions: ['not a fen', 'still not a fen'],
  };
  assert.throws(() => classify({ ...broken, reviews: broken.reviews.slice(-2) }));
});

test('EC sacrifice labels survive without the removed piece-offer gate, and unconfirmed EC Brilliant becomes Interesting', () => {
  const examples = JSON.parse(
    readFileSync(new URL('./fixtures/noSweat/stockfish18-fast.json', import.meta.url), 'utf8'),
  );
  const game = examples.runs.find((g: any) => g.name === 'byrne-fischer-1956');
  const window = (ply: number): ClassificationInput => ({
    positions: game.positions.slice(ply - 2, ply + 1),
    reviews: game.scores.slice(ply - 2, ply + 1).map((s: any) => ({
      current: {
        depth: s.depth,
        lines: s.lines.map((l: any) => ({
          ...(l.mate === null ? { cp: l.cp } : { mate: l.mate }),
          moves: l.moves,
        })),
      },
    })),
    move: game.moves[ply - 1],
  });
  const qa3 = window(23);
  assert.equal(isSacrifice(qa3.positions[1], qa3.positions[2]), true);
  assert.equal(
    evaluateBrilliantExchange(
      qa3.positions,
      qa3.reviews[1].current.lines,
      qa3.reviews[2].current.lines,
      qa3.move,
    ).candidate,
    false,
  );
  assert.equal(classify(qa3).symbol, '!?', 'EC Interesting does not require an OBF piece offer');
  const ne2 = window(38);
  assert.equal(classify(ne2).symbol, '!?', 'EC Brilliant falls back when OBF does not award');
  // Controlled scores on this legal sacrifice test the mover-relative cutoff,
  // including the exact boundary, for both colors. OBF sees no qualifying offer.
  for (const color of ['black', 'white'] as const) {
    const input = structuredClone(ne2);
    if (color === 'white')
      input.positions = input.positions.map(fen => {
        const parts = fen.split(' ');
        parts[0] = parts[0]
          .split('/')
          .reverse()
          .map(rank =>
            rank.replace(/[a-zA-Z]/g, piece =>
              piece === piece.toUpperCase() ? piece.toLowerCase() : piece.toUpperCase(),
            ),
          )
          .join('/');
        parts[1] = parts[1] === 'w' ? 'b' : 'w';
        return parts.join(' ');
      });
    const flipUci = (move: string) =>
      color === 'black' ? move : move.replace(/[1-8]/g, rank => String(9 - Number(rank)));
    input.move = flipUci(input.move);
    for (const review of input.reviews)
      for (const line of review.current.lines) line.moves = line.moves.map(flipUci);
    const sign = color === 'white' ? 1 : -1;
    for (const cp of [-201, -200, -199, 0]) {
      input.reviews[1].current.lines[0].cp = sign * (cp - 10);
      input.reviews[1].current.lines[1].cp = sign * -700;
      input.reviews[2].current.lines[0].cp = sign * cp;
      assert.equal(
        annotation(
          input.reviews[0].current.lines[0],
          input.reviews[1].current,
          input.reviews[2].current.lines[0],
          color,
          input.move,
          isSacrifice(input.positions[1], input.positions[2]),
        ),
        '!!',
        `${color} ${cp}: original EC Brilliant`,
      );
      assert.equal(
        evaluateBrilliantExchange(
          input.positions,
          input.reviews[1].current.lines,
          input.reviews[2].current.lines,
          input.move,
        ).brilliant,
        false,
      );
      assert.equal(classify(input).symbol, cp > -200 ? '!?' : '', `${color} ${cp}`);
    }
  }
});

test('OBF can award Brilliant even when EC marks the move as an inaccuracy', () => {
  const c = cases.find(c => c.key === '178103271399:41')!;
  assert.equal(c.san, 'Bxh6');
  const n = c.input.reviews.length;
  assert.equal(
    annotation(
      c.input.reviews[n - 3]?.current.lines[0],
      c.input.reviews[n - 2].current,
      c.input.reviews[n - 1].current.lines[0],
      position(c.input.positions[n - 2]).turn,
      c.input.move,
      isSacrifice(c.input.positions[n - 2], c.input.positions[n - 1]),
    ),
    '?!',
  );
  assert.equal(classify(c.input).symbol, '!!');
});
