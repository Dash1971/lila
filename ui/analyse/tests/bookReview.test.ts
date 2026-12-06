import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import { init, attributesModule } from 'snabbdom';

import { annotationShapes } from 'lib/game/glyphs';
import { licon } from 'lib/licon';
import { bookCountLabel, bookGlyphs, bookLabel } from 'lib/nosweat/book';
import { mainlineNodeList } from 'lib/tree/ops';
import type { TreeNodeBase } from 'lib/tree/types';
import { hl } from 'lib/view';

import type AnalyseCtrl from '../src/ctrl';
import { LocalAnalysisEngine, type LocalAnalysisResult } from '../src/local/localAnalysisEngine';
import { nextGlyphSymbol } from '../src/nodeFinder';
import { BookMoves, bookDetails, nextBookMove } from '../src/noSweatBook';
import type { Annotation } from '../src/noSweatClassify';
import { FullGameClassifier, classificationCounts, qualityGlyph } from '../src/noSweatFullReview';
import { lastOpeningIndex, loadOpenings, openingEpd } from '../src/noSweatOpening';
import { boardPgn } from '../src/noSweatPgn';
import { renderCurrentNode } from '../src/nvuiUtil';
import pgnImport from '../src/pgnImport';
import { treeReconstruct } from '../src/util';
import { renderMoveNodes } from '../src/view/components';

const rows = JSON.parse(
  readFileSync(new URL('../../../public/nosweat/openings.json', import.meta.url), 'utf8'),
);
const fork = '1. e4 e5 2. Nf3 Nc6 3. Nc3 Nf6 4. Bc4 Nxe4 5. Nxe4 d5';
function line(pgn = fork) {
  const data = pgnImport(pgn, true);
  const root = treeReconstruct(data.treeParts!, 'standard', data.sidelines);
  return { data, root, nodes: mainlineNodeList(root) };
}

// Loading is shared by the existing opening label, Book display and fresh review.
test('failed opening downloads can retry and simultaneous readers share one request', async () => {
  (site as any).asset = { url: (path: string) => path };
  const fetch = mock.method(globalThis, 'fetch', async () => new Response('unavailable', { status: 503 }));
  await assert.rejects(loadOpenings(), /Opening names unavailable/);
  fetch.mock.mockImplementation(async () => new Response(JSON.stringify(rows)));
  const first = loadOpenings();
  assert.equal(first, loadOpenings());
  const table = await first;
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(table.size, rows.length);
  fetch.mock.restore();
});

test('all moves through the last named position are Book, including the fork-trick gaps, for both colors', async () => {
  const table = await loadOpenings();
  const { nodes } = line();
  assert.equal(table.has(openingEpd(nodes[8].fen)!), false, '4...Nxe4 is not itself a named position');
  assert.equal(table.has(openingEpd(nodes[9].fen)!), false, '5.Nxe4 is not itself a named position');
  assert.equal(
    lastOpeningIndex(
      nodes.map(n => n.fen),
      table,
    ),
    10,
  );
  const books = new BookMoves();
  assert.equal(books.has(nodes[0], nodes, true), false, 'the initial position is not a move');
  assert.ok(nodes.slice(1).every(n => books.has(n, nodes, true)));
  assert.equal(books.has(nodes[8], nodes, false), false, 'no labels before review or after clearing it');
  assert.equal(books.has({ ...nodes[8] }, nodes, true), false, 'a sideline cannot inherit labels by ply');
  for (const color of ['white', 'black'] as const) {
    nodes.slice(1).forEach(n => (n.glyphs = [qualityGlyph('!!')!]));
    assert.deepEqual(
      classificationCounts(nodes, color, n => books.has(n, nodes, true)),
      [0, 0, 0, 0, 0, 0],
    );
  }
  const shorter = nodes.slice(0, 9);
  assert.equal(
    books.has(nodes[8], shorter, true),
    false,
    'removing the later named position removes the gap label',
  );
  assert.equal(lastOpeningIndex([nodes[0].fen, 'invalid'], table), -1);
  assert.equal(lastOpeningIndex([nodes[10].fen.replace(/\d+ \d+$/, '77 90')], table), 0);
});

test('fresh full review skips Book awards but retains the complete evidence window for later moves', async () => {
  const { nodes } = line(fork + ' 6. Bd3');
  const table = await loadOpenings();
  assert.equal(
    lastOpeningIndex(
      nodes.map(n => n.fen),
      table,
    ),
    10,
  );
  const classify = mock.fn(async () => ({
    symbol: '!!' as const,
    withheld: false,
    accuracy: 100,
    cpLoss: 0,
    version: 'test',
  }));
  const search = mock.fn(async () => ({ current: { depth: 12, lines: [{ cp: 0, moves: ['e2e4'] }] } }));
  const scores = nodes.map(n => (n.eval = { cp: 42, depth: 12, fen: n.fen, pvs: [], knodes: 1 }));
  const verifier = new FullGameClassifier({ classify, search });
  const result = await verifier.run(
    nodes,
    new AbortController().signal,
    () => true,
    () => {},
    undefined,
    10,
  );
  assert.deepEqual([...result], [[11, '!!']]);
  assert.equal(search.mock.callCount(), nodes.length);
  assert.equal(classify.mock.callCount(), 1);
  assert.deepEqual(
    classify.mock.calls[0].arguments[0].positions,
    nodes.slice(9, 12).map(n => n.fen),
  );
  assert.deepEqual(
    nodes.map(n => n.eval),
    scores,
    'classification never rewrites graph or accuracy evidence',
  );
});

test('Book overrides quality display, keeps authored annotations and exports no synthetic NAG', () => {
  const { data, root, nodes } = line();
  const move = nodes[8];
  move.glyphs = [
    { id: 3, symbol: '!!', name: 'Brilliant' },
    { id: 14, symbol: '±', name: 'White is better' },
  ];
  const imported = structuredClone(move.glyphs);
  const glyphs = bookGlyphs(move.glyphs);
  assert.deepEqual(
    glyphs.map(g => g.symbol),
    ['book', '±'],
  );
  assert.deepEqual(move.glyphs, imported);
  const patch = init([attributesModule]);
  const host = document.createElement('div');
  document.body.append(host);
  const vnode = patch(
    host,
    hl('div', [hl('move', renderMoveNodes(move, false, true, false, glyphs)), bookDetails(move)]),
  );
  const element = vnode.elm as HTMLElement;
  assert.equal(element.querySelector('glyph[data-icon]')?.getAttribute('data-icon'), licon.Book);
  assert.equal(element.querySelector('glyph')?.getAttribute('aria-label'), 'Book');
  assert.equal(element.querySelector('[role="status"]')?.textContent, 'Nxe4Book');
  assert.ok(!element.textContent?.includes('!!'));
  assert.ok(annotationShapes({ ...move, glyphs })[0].customSvg?.html.includes('<path'));
  const pgn = boardPgn({ data, tree: { root } } as unknown as AnalyseCtrl);
  assert.ok(!pgn.includes('book') && !pgn.includes('$0'));
  assert.ok(pgn.includes('$3'), 'authored annotations still round-trip');
  element.remove();
});

test('Book copy is supplied in every supported native catalog', () => {
  const locales = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'hi-IN', 'ja-JP', 'ko-KR', 'pt-BR', 'ru-RU', 'zh-CN'];
  const previous = i18n;
  for (const locale of locales) {
    const xml = readFileSync(
      new URL(`../../../translation/dest/site/${locale}.xml`, import.meta.url),
      'utf8',
    );
    const label = xml.match(/<string name="muteBook">([^<]+)<\/string>/)![1];
    const help = xml.match(/<string name="muteBookHelp">([^<]+)<\/string>/)![1];
    assert.ok(label && help && !label.includes('%') && !help.includes('%'));
    (globalThis as any).i18n = { site: { muteBook: label, muteBookHelp: help } };
    assert.equal(bookLabel(), label);
    const host = document.createElement('div');
    const vnode = init([attributesModule])(host, bookDetails({ san: 'Nxe4' } as TreeNodeBase));
    const element = vnode.elm as HTMLElement;
    assert.equal(element.title, help);
    assert.ok(element.textContent?.endsWith(label));
    element.remove();
  }
  (globalThis as any).i18n = previous;
});

test('transpositions and the Fried Liver use the same named-position rule', async () => {
  const table = await loadOpenings();
  const first = line('1. d4 Nf6 2. c4 e6 3. Nc3 Bb4').nodes;
  const transposed = line('1. c4 e6 2. Nc3 Nf6 3. d4 Bb4').nodes;
  assert.equal(openingEpd(first[6].fen), openingEpd(transposed[6].fen));
  assert.equal(
    lastOpeningIndex(
      first.map(n => n.fen),
      table,
    ),
    6,
  );
  assert.equal(
    lastOpeningIndex(
      transposed.map(n => n.fen),
      table,
    ),
    6,
  );
  const fried = line('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7').nodes;
  const books = new BookMoves();
  assert.ok(books.has(fried[11], fried, true), 'Fried Liver Nxf7 is opening theory');
});

test('fresh review removes computed Book grades and retains imported annotations and native metrics', async () => {
  const { nodes, root } = line(fork + ' 6. Bd3');
  nodes[8].glyphs = [qualityGlyph('!!')!];
  nodes[9].glyphs = [{ id: 1, symbol: '!', name: 'Good' }];
  const ctrl = {
    noSweat: {},
    synthetic: true,
    mainline: nodes,
    tree: { root },
    isCevalAllowed: () => true,
    ceval: { engines: { getEngine: () => ({ tech: 'NNUE', assets: {} }) } },
  } as unknown as AnalyseCtrl;
  const engine = new LocalAnalysisEngine(ctrl);
  const summary = { white: { accuracy: 90, acpl: 23 }, black: { accuracy: 89, acpl: 25 } };
  const result = { localUpdate: { tree: root, analysis: summary } } as unknown as LocalAnalysisResult;
  const run = mock.method(FullGameClassifier.prototype, 'run', async (...args) => {
    assert.equal(args[5], 10);
    return new Map<number, Annotation>([
      [8, '!!'],
      [11, '?!'],
    ]);
  });
  try {
    assert.equal(await engine.verifyBrilliants(result, () => {}), true);
    assert.deepEqual(nodes[8].glyphs, []);
    assert.equal(nodes[9].glyphs?.[0].comp, undefined);
    assert.equal(nodes[11].glyphs?.[0].symbol, '?!');
    assert.deepEqual(result.localUpdate.analysis, summary);
    ctrl.mainline = nodes.slice(0, -1);
    assert.equal(
      await engine.verifyBrilliants(result, () => {}),
      false,
      'changed lines cannot commit a Book result',
    );
    assert.equal(run.mock.callCount(), 1);
  } finally {
    run.mock.restore();
  }
});

test('grade navigation skips Book and the nonvisual move details announce its translated label', async () => {
  await loadOpenings();
  const { nodes } = line(fork + ' 6. Bd3');
  nodes[9].glyphs = [qualityGlyph('!!')!];
  nodes[11].glyphs = [qualityGlyph('!!')!];
  const books = new BookMoves();
  assert.equal(
    nextGlyphSymbol('white', '!!', nodes, 0, n => !books.has(n, nodes, true)),
    nodes[11],
  );
  const ctrl = {
    node: nodes[8],
    path: '',
    settings: { showMainlineAnalysis: true },
    noSweat: { isBook: () => true },
  } as unknown as AnalyseCtrl;
  const context = { ctrl, moveStyle: { get: () => 'san' } } as Parameters<typeof renderCurrentNode>[0];
  assert.ok(renderCurrentNode(context).includes('Book'));
  ctrl.settings.showMainlineAnalysis = false;
  assert.ok(!renderCurrentNode(context).includes('Book'));
});

test('Book count navigation cycles by side from any ply and honors the current Book set', () => {
  const nodes = Array.from({ length: 13 }, (_, i) => ({ ply: i + 32, fen: '', uci: i ? 'a2a3' : undefined }));
  const isBook = (n: TreeNodeBase) => n.ply <= 42;
  assert.equal(nextBookMove(nodes, 'white', 32, isBook)?.ply, 33);
  assert.equal(nextBookMove(nodes, 'white', 33, isBook)?.ply, 35);
  assert.equal(nextBookMove(nodes, 'white', 42, isBook)?.ply, 33);
  assert.equal(nextBookMove(nodes, 'black', 33, isBook)?.ply, 34);
  assert.equal(nextBookMove(nodes, 'black', 42, isBook)?.ply, 34);
  assert.equal(nextBookMove(nodes, 'black', 5, isBook)?.ply, 34);
  assert.equal(
    nextBookMove(nodes, 'white', 33, () => false),
    undefined,
  );
});

test('Book count action uses the native formatted translation in all ten locales', () => {
  const previous = i18n;
  for (const locale of [
    'en-US',
    'de-DE',
    'es-ES',
    'fr-FR',
    'hi-IN',
    'ja-JP',
    'ko-KR',
    'pt-BR',
    'ru-RU',
    'zh-CN',
  ]) {
    const xml = readFileSync(
      new URL(`../../../translation/dest/site/${locale}.xml`, import.meta.url),
      'utf8',
    );
    const template = xml.match(/<string name="muteBookCount">([^<]+)<\/string>/)![1];
    assert.deepEqual([...template.matchAll(/%\d\$s/g)].map(m => m[0]).sort(), ['%1$s', '%2$s']);
    (globalThis as any).i18n = {
      site: {
        white: 'W',
        black: 'B',
        muteBookCount: (side: string, count: number) =>
          template.replace('%1$s', side).replace('%2$s', String(count)),
      },
    };
    assert.equal(bookCountLabel('white', 5), template.replace('%1$s', 'W').replace('%2$s', '5'));
    assert.equal(bookCountLabel('black', 0), template.replace('%1$s', 'B').replace('%2$s', '0'));
  }
  (globalThis as any).i18n = previous;
});
