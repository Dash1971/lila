import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributesModule, init, type VNode } from 'snabbdom';

import { saveEnginePreferences } from 'lib/nosweat/engineSettings';
import { defaultEnginePreferences } from 'lib/nosweat/preferences';
import { hl } from 'lib/view';

import type PuzzleCtrl from '../src/ctrl';
import { puzzleMaiaChannel, fitPuzzleMaiaRow, PuzzleMaia } from '../src/noSweatMaia';

const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const primary = [
  { uci: 'e2e4', probability: 0.492 },
  { uci: 'd2d4', probability: 0.172 },
  { uci: 'g1f3', probability: 0.048 },
  { uci: 'c2c4', probability: 0.2876 },
  { uci: 'b1c3', probability: 0.0004 },
];

test('one-line fitting preserves raw probability mass and restores previews when width grows', () => {
  const channel = {
    id: 'fit',
    fen,
    rating: 1600,
    candidates: primary,
    color: 'orange',
    status: '',
    expanded: false,
    toggle: () => {},
    play: () => {},
  };
  const host = document.createElement('div');
  document.body.append(host);
  const vnode = init([attributesModule])(host, puzzleMaiaChannel(channel));
  const root = vnode.elm as HTMLElement;
  const row = root.querySelector<HTMLElement>('.nosweat-maia-line')!;
  let width = 240;
  Object.defineProperty(row, 'clientWidth', { get: () => width });
  Object.defineProperty(row, 'scrollWidth', {
    get: () =>
      140 + [...row.querySelectorAll<HTMLElement>('.nosweat-maia-move')].filter(e => !e.hidden).length * 60,
  });
  fitPuzzleMaiaRow(row, channel);
  assert.equal([...row.querySelectorAll<HTMLElement>('.nosweat-maia-move')].filter(e => !e.hidden).length, 1);
  assert.equal(row.querySelector('.nosweat-maia-other')!.textContent, 'Other 50.8%');
  assert.equal(root.querySelectorAll('.nosweat-puzzle-policy tbody tr').length, primary.length);
  width = 400;
  fitPuzzleMaiaRow(row, channel);
  assert.ok([...row.querySelectorAll<HTMLElement>('.nosweat-maia-move')].every(e => !e.hidden));
  assert.equal(row.querySelector('.nosweat-maia-other')!.textContent, 'Other 28.8%');
  root.remove();
});

test('compact channels preserve raw probabilities and independently expand all legal moves', () => {
  const patch = init([attributesModule]);
  const host = document.createElement('div');
  document.body.append(host);
  let vnode: VNode | Element = host;
  const expanded = [false, false];
  const played: string[] = [];
  const render = () => {
    vnode = patch(
      vnode,
      hl(
        'section',
        [primary, [...primary].reverse()].map((candidates, i) =>
          puzzleMaiaChannel({
            id: `maia-${i}`,
            fen,
            rating: i ? 2600 : 1600,
            candidates,
            color: 'orange',
            status: '',
            expanded: expanded[i],
            toggle: () => {
              expanded[i] = !expanded[i];
              render();
            },
            play: uci => played.push(uci),
          }),
        ),
      ),
    );
  };
  render();
  const root = () => vnode.elm as HTMLElement;
  const other = (index: number) => root().querySelectorAll<HTMLButtonElement>('.nosweat-maia-other')[index];
  const panels = () => [...root().querySelectorAll<HTMLElement>('.nosweat-puzzle-policy')];
  assert.equal(other(0).textContent, 'Other 28.8%');
  assert.equal(other(1).textContent, 'Other 66.4%');
  assert.equal(root().querySelector('.nosweat-maia-probability')!.textContent, '49.2%');
  assert.equal(root().querySelectorAll('.nosweat-maia-move').length, 6);
  assert.ok(!root().textContent.includes('·'));
  assert.ok(panels().every(panel => panel.hidden));
  other(0).click();
  assert.equal(other(0).getAttribute('aria-expanded'), 'true');
  assert.equal(other(0).getAttribute('aria-controls'), panels()[0].id);
  assert.deepEqual(
    panels().map(panel => panel.hidden),
    [false, true],
  );
  assert.equal(panels()[0].querySelectorAll('tbody tr').length, primary.length);
  assert.equal(panels()[0].querySelector('tbody tr:last-child td:last-child')!.textContent, '<0.1%');
  panels()[0].querySelector<HTMLButtonElement>('tbody tr:last-child button')!.click();
  assert.deepEqual(played, ['b1c3']);
  other(0).click();
  other(0).click();
  other(1).click();
  assert.deepEqual(
    panels().map(panel => panel.hidden),
    [false, false],
  );
  other(0).click();
  assert.deepEqual(
    panels().map(panel => panel.hidden),
    [true, false],
  );
  root().remove();
});

test('pending and terminal channels have no misleading Other control', () => {
  const patch = init([attributesModule]);
  for (const status of ['Analyzing…', 'No legal moves']) {
    const host = document.createElement('div');
    document.body.append(host);
    const vnode = patch(
      host,
      puzzleMaiaChannel({
        id: 'empty',
        fen,
        rating: 1600,
        candidates: [],
        color: 'orange',
        status,
        expanded: true,
        toggle: () => assert.fail('empty channel cannot expand'),
        play: () => {},
      }),
    );
    const root = vnode.elm as HTMLElement;
    assert.equal(root.querySelector('.nosweat-maia-status')!.textContent, status);
    assert.equal(root.querySelector('.nosweat-maia-other'), null);
    assert.ok(root.querySelector<HTMLElement>('.nosweat-puzzle-policy')!.hidden);
    root.remove();
  }
});

test('puzzle Maia labels are keyboard-accessible rating buttons for their own channel', () => {
  const chosen: number[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const vnode = init([attributesModule])(
    host,
    hl(
      'section',
      [1600, 2600].map((rating, i) =>
        puzzleMaiaChannel({
          id: `rating-${i}`,
          fen,
          rating,
          candidates: primary,
          color: 'orange',
          status: '',
          expanded: false,
          toggle: () => {},
          play: () => {},
          chooseRating: () => chosen.push(rating),
        }),
      ),
    ),
  );
  const root = vnode.elm as HTMLElement;
  const labels = root.querySelectorAll<HTMLButtonElement>('button.nosweat-maia-label');
  assert.equal(labels.length, 2);
  assert.equal(labels[0].getAttribute('aria-haspopup'), 'dialog');
  labels[0].click();
  labels[1].click();
  assert.deepEqual(chosen, [1600, 2600]);
  root.remove();
});

test('puzzle review drops only the second row and still withholds all Maia UI while solving', () => {
  const ctrl = {
    mode: 'view',
    cevalEnabled: () => true,
    threatMode: () => false,
    node: { fen, outcome: () => undefined },
    data: { puzzle: { id: 'test' } },
    setAutoShapes: () => {},
    redraw: () => {},
  } as unknown as PuzzleCtrl;
  const maia = new PuzzleMaia(ctrl);
  saveEnginePreferences({ ...defaultEnginePreferences });
  const host = document.createElement('div');
  document.body.append(host);
  const patch = init([attributesModule]);
  let vnode = patch(host, maia.view()!);
  assert.equal((vnode.elm as HTMLElement).querySelectorAll('.nosweat-maia-channel').length, 2);
  saveEnginePreferences({ ...defaultEnginePreferences, secondMaiaEnabled: false });
  vnode = patch(vnode, maia.view()!);
  assert.equal((vnode.elm as HTMLElement).querySelectorAll('.nosweat-maia-channel').length, 1);
  assert.equal((vnode.elm as HTMLElement).querySelector('.nosweat-maia-label')!.textContent, 'M1500');
  saveEnginePreferences({ ...defaultEnginePreferences, maiaArrows: false });
  vnode = patch(vnode, maia.view()!);
  assert.ok(
    (vnode.elm as HTMLElement).querySelector('.nosweat-maia-settings'),
    'settings remain reachable with arrows off',
  );
  assert.equal((vnode.elm as HTMLElement).querySelectorAll('.nosweat-maia-channel').length, 2);
  ctrl.mode = 'play';
  assert.equal(maia.view(), undefined);
  maia.cancel();
  (vnode.elm as HTMLElement).remove();
});

test('puzzle popup shares native context but cannot expose assistance while solving, hidden or in threat mode', () => {
  const ctrl = {
    mode: 'view',
    cevalEnabled: () => true,
    threatMode: () => false,
    node: { fen, outcome: () => undefined },
    nodeList: [{ fen }],
    data: { puzzle: { id: 'lab' } },
    flipped: () => false,
    pov: 'white',
    setAutoShapes: () => {},
    redraw: () => {},
    ceval: { hovering: () => null },
  } as unknown as PuzzleCtrl;
  const model = new PuzzleMaia(ctrl);
  const source = (model as any).lab.source;
  assert.equal(source.snapshot().fen, fen);
  assert.equal(source.snapshot().byRating, (model as any).engine.byRating);
  ctrl.mode = 'play';
  assert.equal(source.snapshot(), undefined);
  assert.equal(model.view(), undefined);
  ctrl.mode = 'view';
  ctrl.threatMode = () => true;
  assert.equal(source.snapshot(), undefined);
  ctrl.threatMode = () => false;
  ctrl.cevalEnabled = () => false;
  assert.equal(source.snapshot(), undefined);
  model.cancel();
});

test('puzzle Lab carries only a native marked solution continuation, and never exposes it during play', () => {
  const ctrl = {
    mode: 'view',
    cevalEnabled: () => true,
    threatMode: () => false,
    node: { fen, outcome: () => undefined, children: [{ uci: 'e2e4' }, { uci: 'd2d4', puzzle: 'good' }] },
    nodeList: [{ fen }],
    data: { puzzle: { id: 'solution' } },
    flipped: () => false,
    pov: 'white',
    setAutoShapes: () => {},
    redraw: () => {},
    ceval: { hovering: () => null },
  } as unknown as PuzzleCtrl;
  const model = new PuzzleMaia(ctrl);
  const source = (model as any).lab.source;
  assert.equal(source.snapshot().puzzleSolution, 'd2d4');
  ctrl.node.children = [];
  assert.equal(source.snapshot().puzzleSolution, undefined, 'an unmarked variation is not the puzzle answer');
  ctrl.mode = 'play';
  assert.equal(source.snapshot(), undefined);
  model.cancel();
});
