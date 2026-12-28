import { Chess } from 'chessops/chess';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { advance, epd, initial, OpeningBook, played, rehearsal, sample } from '../src/openingBook';

const read = (name: string) =>
  JSON.parse(readFileSync(new URL('../../../public/nosweat/' + name + '.json', import.meta.url), 'utf8'));
const book = new OpeningBook(read('openings'), read('opening-lines'));
const play = (...moves: string[]) => {
  const pos = Chess.default();
  return [initial, ...moves.map(m => advance(pos, m))];
};

test('every named position is reached by its legal sequence, including castling', () => {
  assert.equal(book.lines.length, 3810);
  for (const line of book.lines) assert.equal(epd(line.steps[line.steps.length - 1].fen), line.id);
  assert.throws(() => new OpeningBook([[epd(initial.fen), 'A00', 'test']], ['e2e4']));
  assert.equal(play('e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1e2', 'g8f6', 'e1g1')[7].san, 'O-O');
});
test('board, name, ECO, favorites and alternative move orders compose', () => {
  const fen = play('e2e4', 'c7c5')[2].fen;
  assert.equal(book.find(fen, '', 'top').length, 401);
  const najdorf = book.find(fen, 'Najdorf', 'top');
  assert.equal(najdorf.length, 33);
  assert.equal(najdorf[0].eco, 'B90');
  assert.deepEqual(book.find(fen, 'sicilian defence B90', 'top', new Set([najdorf[0].id])), [najdorf[0]]);
  assert.equal(book.find(fen, 'French Variation', 'top').length, 4);
  assert.equal(book.find(fen, 'Ruy Lopez', 'top').length, 0);
  const transposed = play('g1f3', 'd7d5', 'd2d4')[3];
  assert.ok(book.find(transposed.fen, '', 'top').some(l => l.moves.startsWith('1. d4 d5 2. Nf3')));
});
test('rehearse the chosen line only while it matches, then switch to Maia', () => {
  const line = book.find(initial.fen, 'Najdorf', 'top')[0];
  assert.equal(rehearsal([initial], line), 'e2e4');
  assert.equal(rehearsal(play('e2e4'), line), 'c7c5');
  assert.equal(rehearsal(play('d2d4'), line), undefined);
  assert.equal(rehearsal(line.steps, line), undefined);
  const moves = [
    { uci: 'g1f3', probability: 0.6 },
    { uci: 'b1c3', probability: 0.4 },
  ];
  assert.equal(sample(moves, 0.59), 'g1f3');
  assert.equal(sample(moves, 0.6), 'b1c3');
});
test('count only the trainee’s own moves after the selected position', () => {
  const steps = play('e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4');
  assert.equal(played(steps, 2, 'white'), 2);
  assert.equal(played(steps, 2, 'black'), 1);
  assert.equal(played(steps, 3, 'white'), 1);
  assert.equal(played(steps, 0, 'black'), 2);
});
