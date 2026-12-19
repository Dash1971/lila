import { Chess } from 'chessops/chess';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { assess, decisions, styleMatch, summary, type Decision } from '../src/drillScores';
import { advance, initial } from '../src/openingBook';

const pos = Chess.default();
const steps = [initial, ...['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'].map(uci => advance(pos, uci))];
test('only pre-move positions of the trainee after setup count, even when Maia moves first', () => {
  assert.deepEqual(
    decisions(steps, 1, 'white').map(d => [d.ply, d.played.san]),
    [
      [2, 'Nf3'],
      [4, 'Bb5'],
    ],
  );
  assert.deepEqual(
    decisions(steps, 2, 'black').map(d => [d.ply, d.played.san]),
    [[3, 'Nc6']],
  );
  assert.deepEqual(decisions(steps, 4, 'black'), []);
  assert.equal(styleMatch([], [600]), undefined);
});

test('style uses complete mean log likelihood and the Maia floor, never a partial or arithmetic ranking', () => {
  const turns = decisions(steps, 1, 'white');
  const ratings = Array.from({ length: 21 }, (_, i) => 600 + i * 100);
  for (const rating of ratings)
    turns.forEach((d, i) =>
      d.byRating.set(rating, [
        {
          uci: d.played.uci,
          probability: rating === 2600 ? 0.3 : rating === 600 ? [0.9, 0.01][i] : 0,
        },
      ]),
    );
  const match = styleMatch(turns, ratings)!;
  assert.equal(match.best.rating, 2600);
  assert.equal(match.best.score, 1 + Math.log(0.3) / 8);
  assert.equal(match.distribution[1].score, 1 + Math.log(0.001) / 8);
  turns[1].byRating.delete(600);
  assert.equal(styleMatch(turns, ratings), undefined);
});

function gradeInput(playedCp: number, otherCp: number, p: number): Decision {
  const turn = decisions(steps, 2, 'black')[0];
  turn.byRating.set(1600, [
    { uci: 'b8c6', probability: p },
    { uci: 'g8f6', probability: 1 - p },
  ]);
  turn.scores.set('b8c6', { score: { cp: playedCp }, depth: 12 });
  turn.scores.set('g8f6', { score: { cp: otherCp }, depth: 12 });
  return turn;
}
test('grade for Black uses Black win rates, rare weighted gains and complete depth 12 evidence', () => {
  const grade = (d: Decision) => assess(d, 1600, false)?.quality;
  assert.equal(grade(gradeInput(-300, 0, 0.1)), 'excellent');
  assert.equal(grade(gradeInput(-300, 0, 0.11)), 'good');
  assert.equal(grade(gradeInput(0, 0, 0.01)), 'good');
  assert.equal(grade(gradeInput(100, 0, 0.2)), 'inaccuracy');
  assert.equal(grade(gradeInput(300, 0, 0.1)), 'blunder');
  const shallow = gradeInput(300, 0, 0.1);
  shallow.scores.get('g8f6')!.depth = 11;
  assert.equal(grade(shallow), undefined);
  shallow.scores.delete('g8f6');
  assert.equal(grade(shallow), undefined);
  assert.equal(summary([gradeInput(0, 0, 0.1), shallow], 1600, false).accuracy, undefined);
});
test('accuracy includes excellent moves, critical list keeps the five largest swings', () => {
  const turns = [
    gradeInput(-300, 0, 0.01),
    gradeInput(0, 0, 0.4),
    ...[100, 110, 120, 130, 140, 400].map(cp => gradeInput(cp, 0, 0.2)),
  ];
  const report = summary(turns, 1600, false);
  assert.equal(report.accuracy, 0.25);
  assert.equal(report.critical.length, 5);
  assert.equal(report.critical[0].turn, turns[7]);
});
