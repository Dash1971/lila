import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { position } from 'lib/nosweat/core';
import { AutoQueen, Coords, MoveEvent, ShowResizeHandle } from 'lib/prefs';

import { DrillBoard, type BoardPrefs } from '../src/drillBoard';
import { advance, initial } from '../src/openingBook';
import type { Trainer } from '../src/openingCtrl';

const afterInput = () => new Promise(resolve => setTimeout(resolve, 15));

function fixture(
  t: TestContext,
  fen: string,
  side: Color = 'white',
  prefs: Partial<BoardPrefs> = {},
  stack = true,
) {
  localStorage.setItem('nosweat.stackedPremoves', stack ? '1' : '0');
  const moves: string[] = [];
  const ctrl = {
    current: { ...initial, fen },
    side,
    orientation: side,
    mode: 'drill',
    busy: position(fen).turn !== side,
    get canPlay() {
      return !this.busy && this.mode === 'drill';
    },
    play(move: string) {
      this.current = advance(position(this.current.fen), move);
      this.busy = true;
      moves.push(move);
      this.update();
    },
    redraw() {},
    update() {
      board.sync();
    },
  };
  const board = new DrillBoard(ctrl as unknown as Trainer, {
    animationDuration: 0,
    autoQueen: AutoQueen.OnPremove,
    coords: Coords.Inside,
    destination: true,
    enablePremove: true,
    highlight: true,
    is3d: false,
    moveEvent: MoveEvent.ClickOrDrag,
    resizeHandle: ShowResizeHandle.Never,
    rookCastle: true,
    ...prefs,
  });
  const el = document.createElement('div');
  document.createElement('div').appendChild(el);
  board.mount(el);
  const g = board.ground!;
  t.after(() => {
    board.destroy();
    localStorage.removeItem('nosweat.stackedPremoves');
  });
  const input = async (orig: Key, dest: Key) => {
    g.selectSquare(orig);
    g.selectSquare(dest);
    await afterInput();
  };
  const reply = async (move: string) => {
    ctrl.current = advance(position(ctrl.current.fen), move);
    ctrl.busy = false;
    board.reply(position(ctrl.current.fen));
    await afterInput();
  };
  return { board, ctrl, g, input, reply, moves };
}
const e4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

test('stacked premoves project immediately but enter history one at a time', async t => {
  const { ctrl, g, input, reply, moves } = fixture(t, e4);
  await input('g1', 'f3');
  await input('f3', 'g5');
  assert.equal(g.state.pieces.get('g5')?.role, 'knight');
  assert.equal(ctrl.current.fen, e4);
  assert.equal(moves.length, 0);
  await reply('e7e5');
  assert.deepEqual(moves, ['g1f3']);
  assert.equal(g.state.pieces.get('g5')?.role, 'knight');
  await reply('d7d5');
  assert.deepEqual(moves, ['g1f3', 'f3g5']);
  assert.equal(g.state.highlight.custom?.size, 0);
});

test('an illegal first premove clears the rest of the plan', async t => {
  const { g, input, reply, moves } = fixture(t, e4);
  await input('e4', 'd5');
  await input('g1', 'f3');
  await reply('e7e5');
  assert.equal(moves.length, 0);
  assert.equal(g.state.pieces.get('g1')?.role, 'knight');
  assert.equal(g.state.highlight.custom?.size, 0);
});

test('Black can cancel, and a reset rejects late input callbacks', async t => {
  const { board, g, input, reply, moves } = fixture(t, initial.fen, 'black');
  await input('g8', 'f6');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.ok(g.state.pieces.has('g8'));
  g.selectSquare('e7');
  g.selectSquare('e5');
  board.clear();
  await afterInput();
  await reply('d2d4');
  assert.deepEqual(moves, []);
});

test('single premove mode uses the native square pair without projecting', async t => {
  const { g, input, reply, moves } = fixture(t, e4, 'white', {}, false);
  await input('g1', 'f3');
  assert.deepEqual(g.state.premovable.current, ['g1', 'f3']);
  assert.ok(g.state.pieces.has('g1'));
  await reply('e7e5');
  assert.deepEqual(moves, ['g1f3']);
});

test('disabled premoves, coordinates, highlighting and input preferences survive a reply', async t => {
  const { g, input, reply, moves } = fixture(t, e4, 'white', {
    enablePremove: false,
    coords: Coords.Hidden,
    highlight: false,
    destination: false,
    moveEvent: MoveEvent.Click,
  });
  await input('g1', 'f3');
  await reply('e7e5');
  assert.equal(moves.length, 0);
  assert.equal(g.state.premovable.enabled, false);
  assert.equal(g.state.draggable.enabled, false);
  assert.equal(g.state.movable.showDests, false);
  assert.equal(g.state.coordinates, false);
  assert.equal(g.state.highlight.lastMove, false);
});

const promotion = '7k/P7/8/8/8/8/6p1/4K3 w - - 0 1';
test('native promotion can be cancelled or underpromoted', async t => {
  const { board, g, input, moves } = fixture(t, promotion);
  await input('a7', 'a8');
  assert.ok(board.promotion.view());
  board.promotion.cancel();
  assert.ok(g.state.pieces.has('a7'));
  await input('a7', 'a8');
  board.promotion.finish('knight');
  assert.deepEqual(moves, ['a7a8n']);
});

for (const stack of [false, true])
  test('auto queen on premove, stacked=' + stack, async t => {
    const { input, reply, moves } = fixture(t, promotion.replace(' w ', ' b '), 'white', {}, stack);
    await input('a7', 'a8');
    await reply('h8h7');
    assert.deepEqual(moves, ['a7a8q']);
  });

test('queued underpromotion remembers the chosen piece when Maia replies', async t => {
  const { board, g, input, reply, moves } = fixture(t, promotion.replace(' w ', ' b '), 'white', {
    autoQueen: AutoQueen.Never,
  });
  await input('a7', 'a8');
  board.promotion.finish('rook');
  assert.equal(g.state.pieces.get('a8')?.role, 'rook');
  await reply('h8h7');
  assert.deepEqual(moves, ['a7a8r']);
});
test('Black can promote immediately with always-queen', async t => {
  const { input, moves } = fixture(t, promotion.replace(' w ', ' b '), 'black', {
    autoQueen: AutoQueen.Always,
  });
  await input('g2', 'g1');
  assert.deepEqual(moves, ['g2g1q']);
});
test('the castling preference controls king-to-rook without removing king-to-g1', t => {
  const { g } = fixture(t, '4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'white', { rookCastle: false });
  assert.equal(g.state.movable.dests?.get('e1')?.includes('h1'), false);
  assert.equal(g.state.movable.dests?.get('e1')?.includes('g1'), true);
});
