import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { attributesModule, classModule, propsModule, init } from 'snabbdom';

import { pubsub } from 'lib/pubsub';
import { hl } from 'lib/view';

import type AnalyseCtrl from '../src/ctrl';
import { IdbTree } from '../src/idbTree';
import { LocalAnalysisEngine, type LocalAnalysisResult } from '../src/local/localAnalysisEngine';
import { BoardReview } from '../src/noSweatBoardReview';
import { after } from '../src/noSweatCore';
import { FullGameClassifier } from '../src/noSweatFullReview';
import { openingTable } from '../src/noSweatOpening';

const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const makeLine = () => {
  const child = {
    id: 'ab',
    ply: 1,
    uci: 'e2e4',
    fen: fen.replace(' w ', ' b '),
    children: [],
    glyphs: [
      { id: 4, symbol: '??', name: 'Blunder', comp: true },
      { id: 1, symbol: '!', name: 'Good' },
    ],
  };
  return [{ id: '', ply: 0, fen, children: [child] }, child];
};

test('board review stays in memory, is specific to the analyzed line, and clearing retains moves and imported glyphs', async () => {
  const nodes = makeLine();
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root: nodes[0] },
    opts: {},
    data: { game: { id: 'synthetic' } },
    redraw() {},
  } as unknown as AnalyseCtrl;
  const idb = new IdbTree(ctrl);
  const analysis = { id: 'synthetic', white: { accuracy: 90 }, black: { accuracy: 80 } };
  await idb.saveAnalysis({ localUpdate: { analysis, tree: nodes[0] } } as LocalAnalysisResult);
  assert.equal(idb.localAnalysis, analysis);
  ctrl.mainline = [...nodes, { ...nodes[1], ply: 2 }] as any;
  assert.equal(idb.hasLocalAnalysis, false);
  ctrl.mainline = nodes as any;
  assert.equal(idb.hasLocalAnalysis, true);
  await idb.clear('analysis');
  assert.equal(idb.hasLocalAnalysis, false);
  assert.equal(nodes[0].children[0], nodes[1]);
  assert.deepEqual(
    nodes[1].glyphs?.map(g => g.symbol),
    ['!'],
  );
});

test('a board line needs no saved-game export and detects replacement while preparing review', async () => {
  const nodes = makeLine();
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root: nodes[0] },
  } as unknown as AnalyseCtrl;
  const fetch = mock.method(globalThis, 'fetch', async () => {
    throw new Error('no game export exists');
  });
  const engine = new LocalAnalysisEngine(ctrl);
  assert.deepEqual(await engine.getDivision(), {});
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(engine.isCurrent, true);
  ctrl.mainline = [nodes[0]] as any;
  assert.equal(engine.isCurrent, false);
  fetch.mock.restore();
});

test('study review retains its native chapter division request', async () => {
  const nodes = makeLine();
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root: nodes[0] },
    study: { chapterConfigUrl: () => '/study/config/chapter' },
  } as unknown as AnalyseCtrl;
  const fetch = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ middle: 20 })));
  const engine = new LocalAnalysisEngine(ctrl);
  assert.deepEqual(await engine.getDivision(), { middle: 20 });
  assert.equal(fetch.mock.calls[0].arguments[0], '/study/config/chapter?divisionOnly=1');
  fetch.mock.restore();
});

test('opening-table download failures leave Book unavailable and still publish ordinary grades', async () => {
  (site as any).asset = { url: (path: string) => path };
  for (const fail of [
    async () => {
      throw new TypeError('Network unavailable');
    },
    async () => new Response('Not found', { status: 404 }),
  ]) {
    const nodes = makeLine();
    nodes[1].glyphs = [];
    const ctrl = {
      noSweat: {},
      synthetic: true,
      mainline: nodes,
      tree: { root: nodes[0] },
      isCevalAllowed: () => true,
      ceval: { engines: { getEngine: () => ({ tech: 'NNUE', assets: {} }) } },
    } as unknown as AnalyseCtrl;
    const engine = new LocalAnalysisEngine(ctrl);
    const result = { localUpdate: { tree: structuredClone(nodes[0]), analysis: {} } } as LocalAnalysisResult;
    const fetch = mock.method(globalThis, 'fetch', fail);
    const run = mock.method(
      FullGameClassifier.prototype,
      'run',
      async (_nodes, _signal, current, _progress, _quality, bookPly) => {
        assert.equal(current(), true);
        assert.equal(bookPly, -1, 'no Book boundary is invented when the table is unavailable');
        return new Map([[1, '!!' as const]]);
      },
    );
    try {
      assert.equal(await engine.verifyBrilliants(result, () => {}), true);
      assert.equal(run.mock.callCount(), 1);
      assert.equal(fetch.mock.callCount(), 1);
      assert.equal(openingTable(), undefined);
      assert.deepEqual(
        result.localUpdate.tree.children[0].glyphs?.map(g => g.symbol),
        ['!!'],
      );
      assert.equal(engine.busy, false);
    } finally {
      run.mock.restore();
      fetch.mock.restore();
    }
  }
});

test('switching tabs cannot silently cancel whole-game classifications; leaving the page still cancels', async () => {
  const nodes = makeLine();
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root: nodes[0] },
    isCevalAllowed: () => true,
    ceval: { engines: { getEngine: () => ({ tech: 'NNUE', assets: {} }) } },
  } as unknown as AnalyseCtrl;
  (site as any).asset = { url: (path: string) => path };
  const openings = mock.method(globalThis, 'fetch', async () => new Response('[]'));
  const engine = new LocalAnalysisEngine(ctrl);
  const result = { localUpdate: { tree: structuredClone(nodes[0]), analysis: {} } } as LocalAnalysisResult;
  const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  const run = mock.method(FullGameClassifier.prototype, 'run', async (_nodes, signal, current) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
    assert.equal(signal.aborted, false, 'background native review also needs its classifications');
    assert.equal(current(), true);
    window.dispatchEvent(new window.Event('pagehide'));
    assert.equal(signal.aborted, true, 'page navigation must discard the temporary job');
    return new Map();
  });
  try {
    assert.equal(await engine.verifyBrilliants(result, () => {}), false);
  } finally {
    run.mock.restore();
    openings.mock.restore();
    if (hidden) Object.defineProperty(document, 'hidden', hidden);
    else delete (document as any).hidden;
  }
});

test('board uses native review entry point and chart, preserving editable inputs when analysis is cleared', async () => {
  document.documentElement.lang = 'en-US';
  let moves = false;
  const chart = { updateData: mock.fn(), resize() {}, destroy: mock.fn(), selectPly() {} };
  const acpl = mock.fn(async () => chart);
  const load = mock.fn(async (name: string) => (name === 'chart.game' ? { acpl } : {}));
  (site as any).asset = { loadEsm: load };
  const ctrl = {
    noSweat: { mountOpening() {} },
    data: {},
    mainline: [],
    settings: { set() {} },
    canAnalyseMainline: () => moves,
    mainlineAnalysis: undefined,
  } as unknown as AnalyseCtrl;
  const board = new BoardReview(ctrl);
  const host = document.createElement('div');
  document.body.append(host);
  const patch = init([attributesModule, classModule]);
  let vnode = patch(host, board.view(hl('textarea', { attrs: { 'aria-label': 'PGN' } })));
  ctrl.redraw = () => {
    vnode = patch(vnode, board.view(hl('textarea', { attrs: { 'aria-label': 'PGN' } })));
  };
  const root = vnode.elm as HTMLElement;
  const input = root.querySelector('textarea')!;
  input.value = '1. e4 e5';
  assert.equal(root.querySelector<HTMLButtonElement>('.computer-analysis button')!.disabled, true);
  moves = true;
  ctrl.redraw();
  root.querySelector<HTMLButtonElement>('.computer-analysis button')!.click();
  assert.equal(load.mock.calls[0].arguments[0], 'analyse.local');
  assert.deepEqual((load.mock.calls[0].arguments as any)[1].init, { ctrl, start: true });
  const inlineStatus = document.createElement('div');
  inlineStatus.className = 'nosweat-inline-analysis';
  inlineStatus.textContent = 'Classifying moves';
  root.querySelector('.computer-analysis')!.append(inlineStatus);
  (ctrl as any).mainlineAnalysis = {};
  ctrl.redraw();
  assert.equal(root.querySelector('.nosweat-inline-analysis'), inlineStatus);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(acpl.mock.callCount(), 1);
  assert.ok(root.querySelector('.analysis-chart-actions + .analysis-chart-plot canvas'));
  pubsub.emit('analysis.server.progress', ctrl.data);
  ctrl.redraw();
  assert.ok(chart.updateData.mock.callCount() > 0);
  (ctrl as any).mainlineAnalysis = undefined;
  ctrl.redraw();
  assert.equal(chart.destroy.mock.callCount(), 1);
  assert.equal(root.querySelector('.nosweat-inline-analysis'), inlineStatus);
  assert.equal(root.querySelector('textarea'), input);
  assert.equal(input.value, '1. e4 e5');
  patch(vnode, hl('div'));
  root.remove();
});

test('separate native Import and Export tabs preserve drafts and export only the actual board', async t => {
  const { renderInputs } = await import('../src/view/components');
  const child = { id: 'ab', ply: 1, fen: after(fen, 'e2e4'), san: 'e4', uci: 'e2e4', children: [] };
  const tree = { id: '', ply: 0, fen, children: [child] };
  const changePgn = mock.fn();
  const changeFen = mock.fn();
  const ctrl = {
    noSweat: { mountOpening() {} },
    data: { userAnalysis: true, game: { id: 'synthetic', variant: { key: 'standard' } } },
    tree: { root: tree },
    node: tree,
    mainline: [tree, child],
    settings: { set() {} },
    canAnalyseMainline: () => true,
    changePgn,
    changeFen,
    bottomColor: () => 'white',
  } as unknown as AnalyseCtrl;
  const board = new BoardReview(ctrl);
  const host = document.createElement('div');
  document.body.append(host);
  const patch = init([attributesModule, classModule, propsModule]);
  let vnode = patch(host, board.view(renderInputs(ctrl, true)));
  ctrl.redraw = () => {
    vnode = patch(vnode, board.view(renderInputs(ctrl, true)));
  };
  const root = vnode.elm as HTMLElement;
  const tab = (name: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(el => el.textContent === name)!;
  assert.equal(root.querySelectorAll('[role="tab"]').length, 3);
  assert.equal(
    tab('Import').getAttribute('aria-selected'),
    'true',
    'a fresh standalone board opens its native import fields',
  );
  assert.equal(root.querySelector('[role=tab]')!.getAttribute('aria-selected'), 'false');
  assert.deepEqual(
    Array.from(root.querySelectorAll('[role="tab"]'))
      .slice(1)
      .map(el => el.textContent),
    ['Import', 'Export'],
  );
  tab('Import').click();
  const input = root.querySelector<HTMLTextAreaElement>('[aria-label="PGN to import"]')!;
  assert.equal(input.value, '');
  input.value = '1. d4 d5';
  input.dispatchEvent(new window.Event('input'));
  const fenInput = root.querySelector<HTMLInputElement>('[aria-label="FEN to import"]')!;
  assert.equal(fenInput.value, fen, 'FEN starts with the current native position');
  assert.equal(root.querySelectorAll('.import button').length, 1, 'only native PGN action remains');
  assert.ok(root.querySelector('.import .pgn .button-thin.bottom-item.bottom-action'));
  fenInput.value = 'invalid';
  fenInput.dispatchEvent(new window.Event('input'));
  fenInput.dispatchEvent(new window.Event('change'));
  assert.equal(changeFen.mock.callCount(), 0, 'invalid FEN must not navigate');
  fenInput.value = child.fen;
  fenInput.dispatchEvent(new window.Event('input'));
  fenInput.dispatchEvent(new window.Event('change'));
  tab('Export').click();
  const output = root.querySelector('.fen-pgn.active')!;
  assert.equal(output.querySelector('textarea'), null);
  assert.ok(output.querySelector('.pgn')!.textContent.includes('e4'));
  assert.equal(output.querySelector('.pgn')!.textContent.includes('d4'), false);
  assert.equal(output.querySelector<HTMLInputElement>('input')!.readOnly, true);
  assert.equal(output.querySelector<HTMLInputElement>('input')!.value, fen);
  assert.ok(output.querySelector('.copy-me__button.button-metal'));
  assert.deepEqual(
    [...output.querySelectorAll(':scope > div > strong')].map(el => el.textContent),
    ['FEN', 'Image', 'Share', 'PGN'],
  );
  assert.equal(
    output.querySelectorAll('a[role=button]').length,
    2,
    'annotated and raw downloads have separate native targets',
  );
  let downloaded = '';
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    downloaded = this.href;
  });
  output
    .querySelector<HTMLAnchorElement>('a.copy-me__target[role=button]')!
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const downloadedPgn = await (await fetch(downloaded)).text();
  assert.ok(downloadedPgn.includes('e4'));
  assert.equal(downloadedPgn.includes('d4'), false);
  assert.equal(changePgn.mock.callCount(), 0);
  assert.equal(changeFen.mock.callCount(), 1);
  assert.deepEqual(changeFen.mock.calls[0].arguments, [child.fen]);
  tab('Import').click();
  assert.equal(root.querySelector('[aria-label="PGN to import"]'), input);
  assert.equal(input.value, '1. d4 d5');
  root.querySelector<HTMLButtonElement>('.import .pgn button')!.click();
  assert.deepEqual(changePgn.mock.calls[0].arguments, ['1. d4 d5', true]);
  assert.equal(changeFen.mock.callCount(), 1, 'tab switches must not re-import the draft');
  patch(vnode, hl('div'));
  root.remove();
  ctrl.pgnInput = ctrl.fenInput = undefined;
  const nativeHost = document.createElement('div');
  document.body.append(nativeHost);
  const native = patch(nativeHost, renderInputs(ctrl)!);
  const nativeRoot = native.elm as HTMLElement;
  assert.equal(nativeRoot.querySelector('input')!.value, fen);
  assert.ok(nativeRoot.querySelector('textarea')!.value.includes('e4'));
  assert.ok(nativeRoot.querySelector('.bottom-action'), 'the upstream input UI retains its native behavior');
  patch(native, hl('div'));
  nativeRoot.remove();
});

test('saved-game review ignores appended analysis moves without cancelling its Maia classifications', async () => {
  const nodes = makeLine();
  nodes[1].fen = after(fen, 'e2e4');
  nodes[1].children = [
    { id: 'cd', ply: 2, uci: 'e7e5', fen: after(nodes[1].fen, 'e7e5'), children: [] } as any,
  ];
  const ctrl = {
    noSweat: {},
    synthetic: false,
    gamePath: 'ab',
    mainline: [...nodes, nodes[1].children[0]],
    tree: { root: nodes[0] },
    isCevalAllowed: () => true,
    ceval: { engines: { getEngine: () => ({ tech: 'NNUE', assets: {} }) } },
  } as unknown as AnalyseCtrl;
  const engine = new LocalAnalysisEngine(ctrl);
  const reviewed = (engine as any).nodes;
  assert.deepEqual(
    reviewed.map((n: any) => n.ply),
    [0, 1],
  );
  assert.deepEqual(reviewed[1].children, [], 'appended analysis is not part of the reviewed game');
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('[]'));
  const run = mock.method(FullGameClassifier.prototype, 'run', async (line, _signal, current) => {
    assert.deepEqual(
      line.map(n => n.ply),
      [0, 1],
    );
    assert.equal(current(), true, 'a later analysis move cannot cancel a valid game review');
    return new Map();
  });
  try {
    const result = { localUpdate: { tree: reviewed[0], analysis: {} } } as LocalAnalysisResult;
    assert.equal(await engine.verifyBrilliants(result, () => {}), true);
    ctrl.mainline[1] = { ...ctrl.mainline[1], uci: 'd2d4' };
    assert.equal(
      await engine.verifyBrilliants(result, () => {}),
      false,
      'changes inside the game still cancel',
    );
    assert.equal(run.mock.callCount(), 1);
  } finally {
    run.mock.restore();
    fetch.mock.restore();
  }
});

test('native review persistence retains upstream engine metadata and the Mute classification engine identity', async () => {
  const nodes = makeLine();
  nodes[1].fen = after(fen, 'e2e4');
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root: nodes[0] },
    variantKey: 'standard',
    idbTree: { id: 'synthetic' },
    ceval: {
      engineVersion: 19,
      search: { by: { nodes: 1000 } },
      engines: { active: () => ({ id: 'sf19' }) },
    },
  } as unknown as AnalyseCtrl;
  const engine = new LocalAnalysisEngine(ctrl);
  const reviewed = (engine as any).nodes;
  reviewed[0].eval = { cp: 30, pvs: [{ cp: 30, moves: 'e2e4' }] };
  reviewed[1].eval = { cp: 20, pvs: [{ cp: 20, moves: 'e7e5' }] };
  const fetch = mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify({ moves: [{}], summary: { white: {}, black: {} } })),
  );
  try {
    const result = await (engine as any).review({});
    assert.equal(result.engineId, 'sf19');
    assert.deepEqual(result.serverDocument.engine, {
      nodesPerMove: 1000,
      version: 19,
      engineVersion: 19,
      id: 'sf19',
    });
  } finally {
    fetch.mock.restore();
  }
});
