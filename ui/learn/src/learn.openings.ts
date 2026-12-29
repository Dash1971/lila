import { uciToMove } from '@lichess-org/chessground/util';
import {
  attributesModule,
  classModule,
  eventListenersModule,
  h,
  init,
  propsModule,
  type VNode,
} from 'snabbdom';

import * as domData from 'lib/data';
import { licon, type LiconValue } from 'lib/licon';
import { icon, onInsert, initMiniBoardWith } from 'lib/view';

import type { BoardPrefs } from './drillBoard';
import { t } from './drillLibrary';
import { navigation, libraryView, rating, saveButtons } from './drillPicker';
import { drillEntry } from './drillSets';
import { epd, moveNumber, notation, OpeningBook, type Line } from './openingBook';
import { Trainer } from './openingCtrl';
import { controls, review } from './openingReviewView';

const patch = init([attributesModule, classModule, eventListenersModule, propsModule]);
const siteText = i18n.site;
function button(label: string, click: () => void, cls = '', symbol?: LiconValue) {
  return h(
    'button' + cls,
    { on: { click }, attrs: { type: 'button', title: label, 'aria-label': label } },
    symbol ? [icon(symbol)()] : label,
  );
}
function favorite(c: Trainer, l: Line) {
  const saved = c.saved.has(l.id);
  return button(
    t(saved ? 'Unsave' : 'Save') + ' · ' + l.name,
    () => c.toggle(l),
    saved ? '.ot-star.active' : '.ot-star',
    saved ? licon.Star : licon.StarOutline,
  );
}

function board(c: Trainer) {
  const pick = c.picking;
  const r = c.review;
  const grades = r?.report.grades;
  const notationBar = (el: HTMLElement) => {
    const active = el.querySelector<HTMLElement>('.active');
    el.scrollLeft = r
      ? active
        ? active.offsetLeft - el.clientWidth / 2 + active.offsetWidth / 2
        : 0
      : el.scrollWidth;
  };
  return h('div.ot-left', [
    h('div.main-board', [
      h('div.cg-wrap', {
        hook: {
          ...onInsert(el => c.board.mount(el)),
          destroy: () => c.board.destroy(),
        },
      }),
      c.board.promotion.view(),
    ]),
    h('div.ot-foot', [
      h(
        'div.ot-moves',
        { hook: { ...onInsert(notationBar), postpatch: (_, v) => notationBar(v.elm as HTMLElement) } },
        c.steps.length === 1
          ? t('Initial')
          : c.steps.slice(1).map((step, i) =>
              h(
                'button',
                {
                  class: {
                    active: r ? r.ply === i + 1 : i === c.steps.length - 2,
                    [grades?.find(g => g.turn.ply === i)?.quality ?? 'neutral']: true,
                  },
                  attrs: { disabled: !pick && !r && !c.rewindable(i + 1) },
                  on: { click: () => (r ? r.seek(i + 1) : pick ? c.jump(i + 1) : c.rewind(i + 1)) },
                },
                moveNumber(c.steps[i], i === 0) + step.san,
              ),
            ),
      ),
      r && r.turns.length ? controls(r) : null,
      pick
        ? button(siteText.takeback, () => c.jump(Math.max(0, c.steps.length - 2)), '.ot-icon', licon.Back)
        : null,
      c.rewindPly() >= 0
        ? button(siteText.takeback, () => c.rewind(c.rewindPly()), '.ot-icon.ot-undo', licon.Back)
        : null,
      pick ? button(siteText.reset, () => c.jump(0), '.ot-icon', licon.Reload) : null,
      button(siteText.flipBoard, () => c.flip(), '.ot-icon', licon.Switch),
    ]),
  ]);
}

function row(c: Trainer, l: Line, family?: string) {
  const name = family && l.name.startsWith(family + ': ') ? l.name.slice(family.length + 2) : l.name;
  const last = l.steps[l.steps.length - 1];

  return h('div.ot-row', { key: l.id + c.orientation }, [
    h('button.ot-line', { on: { click: () => c.choose(l) } }, [
      h('span.ot-mini', {
        hook: {
          ...onInsert(el => {
            initMiniBoardWith(el, {
              viewOnly: true,
              coordinates: false,
              orientation: c.orientation,
              fen: last.fen,
              lastMove: uciToMove(last.uci),
              drawable: { enabled: false, visible: false },
              addDimensionsCssVarsTo: el,
            });
          }),
          destroy: v => domData.get<CgApi>(v.elm as HTMLElement, 'chessground')?.destroy(),
        },
      }),
      h('span.ot-details', [
        h('strong', [name, h('small', l.eco)]),
        h('span', { attrs: { title: l.moves } }, l.moves),
      ]),
    ]),
    favorite(c, l),
    button(siteText.practice + ' · ' + l.name, () => c.choose(l), '.ot-icon', licon.GreaterThan),
  ]);
}
function picker(c: Trainer) {
  const here = c.book.named.get(epd(c.current.fen))?.name;
  const lines = c.book.find(c.current.fen, c.query, c.order, c.savedOnly ? c.saved : undefined);
  return h(c.savedOnly ? 'section.ot-favorites' : 'section.ot-pick', [
    c.savedOnly ? h('strong', siteText.openings + ' (' + c.saved.size + ')') : null,
    h('label.ot-search', [
      icon(licon.Search)(),
      h('input', {
        attrs: { type: 'search', placeholder: t('Search'), 'aria-label': t('Search'), autocomplete: 'off' },
        props: { value: c.query },
        on: {
          input: (e: Event) => {
            c.query = (e.target as HTMLInputElement).value;
            c.resetList();
          },
        },
      }),
    ]),
    h('div.ot-stats', [
      h('span', { attrs: { 'aria-live': 'polite' } }, [
        (here || t('Lines')) + ' (' + lines.length.toLocaleString(document.documentElement.lang) + ')',
      ]),
      c.steps.length > 1 ? button(t('Clear'), () => c.jump(0)) : null,
      h(
        'select',
        {
          attrs: { 'aria-label': t('Suggested') },
          on: {
            change: (e: Event) => {
              c.order = (e.target as HTMLSelectElement).value;
              c.resetList();
            },
          },
        },
        Object.entries({ top: t('Suggested'), az: 'A–Z', short: t('Shortest'), eco: 'ECO' }).map(
          ([value, label]) => h('option', { attrs: { value, selected: c.order === value } }, label),
        ),
      ),
    ]),
    h('div.ot-results', [
      ...lines.slice(0, c.limit).map(l => row(c, l, here)),
      lines.length > c.limit
        ? button(
            siteText.showMore,
            () => {
              c.limit += 16;
              c.redraw();
            },
            '.ot-more',
          )
        : null,
      !lines.length
        ? h('div.ot-empty', [
            h('p', t('Empty')),
            c.query
              ? button(siteText.clearSearch, () => {
                  c.query = '';
                  c.resetList();
                })
              : null,
          ])
        : null,
    ]),
  ]);
}
function group<T extends number | string>(
  label: string,
  values: T[],
  current: T,
  select: (value: T) => void,
  display: (value: T) => string = String,
) {
  return h('div.ot-field', [
    h('strong', label),
    h(
      'div.ot-group',
      { attrs: { role: 'group', 'aria-label': label } },
      values.map(v =>
        h(
          'button',
          { attrs: { 'aria-pressed': String(v === current) }, on: { click: () => select(v) } },
          display(v),
        ),
      ),
    ),
  ]);
}
function settings(c: Trainer) {
  const parts = c.choice.name.split(': ');
  return h('section.ot-setup', [
    button('←  ' + c.library.backLabel, () => c.back(), '.ot-back'),
    h('div', [
      h('div.ot-tag', [
        h('span', (parts.length > 1 ? parts[0] + ' · ' : '') + c.choice.eco),
        c.source.kind === 'opening' ? favorite(c, c.choice) : null,
      ]),
      h('h2', parts.slice(1).join(': ') || parts[0]),
      h('p', c.choice.moves),
    ]),
    group<Color>(
      t('Side'),
      ['white', 'black'],
      c.side,
      v => {
        c.orientation = c.side = v;
        c.update();
      },
      v => (v === 'white' ? '♔ ' : '♚ ') + siteText[v],
    ),
    rating(c),
    h('label.ot-field.ot-length', [
      h('strong', [t('Length'), h('span', String(c.length ?? '∞'))]),
      h('input', {
        attrs: {
          type: 'range',
          min: 5,
          max: 21,
          step: 1,
          'aria-valuetext': c.length === null ? siteText.unlimited : String(c.length),
        },
        props: { value: String(c.length ?? 21) },
        on: {
          input: (e: Event) => {
            const value = Number((e.target as HTMLInputElement).value);
            c.length = value === 21 ? null : value;
            c.redraw();
          },
        },
      }),
      h('div.ot-scale', [h('span', '5'), h('span', '∞')]),
    ]),
    c.choice.steps.length > 1
      ? h('label.ot-replay', [
          h('input', {
            attrs: { type: 'checkbox' },
            props: { checked: c.replay },
            on: {
              change: () => {
                c.replay = !c.replay;
                c.redraw();
              },
            },
          }),
          t('Replay'),
        ])
      : null,
    saveButtons(c, c.preset),
    button('▷  ' + t('Start'), () => c.start(), '.ot-primary'),
  ]);
}
function session(c: Trainer) {
  if (c.review) return review(c, c.review);
  const target = c.mode === 'target';
  const status = target
    ? t('Reached')
    : c.error
      ? siteText.engineFailed
      : c.busy
        ? t('Thinking')
        : siteText.yourTurn;
  const pgn = notation(c.steps);
  return h('section.ot-setup', [
    button('←  ' + c.library.backLabel, () => c.back(), '.ot-back'),
    h('h2', c.choice.name),
    h('div.ot-tag', [h('strong', siteText[c.side]), 'Maia ' + c.rating]),
    h('div.ot-progress', [
      h('strong', { attrs: { 'aria-live': 'polite' } }, status),
      h('span', c.count + ' / ' + (c.target ?? '∞')),
    ]),
    h('p.ot-history', pgn),
    c.error ? button(siteText.retry, () => void c.request(c.canPlay)) : null,
    c.canPlay && !c.error && !c.board.choosing && !c.hint
      ? button(t('Hint'), () => void c.request(true), '.ot-back')
      : null,
    h('div.ot-actions', [
      button(t('Settings'), () => c.setup(), '.ot-back'),
      button(t('Again'), () => c.start(), '.ot-back'),
      c.library.hasNext ? button(t('NextDrill') + ' →', () => c.next(), '.ot-back.ot-next') : null,
    ]),
    target
      ? h('div.ot-target', [
          button(t('On'), () => c.playOn(), '.ot-primary.ot-extend'),
          button(t('Finish'), () => c.finish(), '.ot-back.ot-finish'),
        ])
      : button(t('Finish'), () => c.finish(), '.ot-primary.ot-finish'),
  ]);
}
function view(c: Trainer) {
  const pick = c.picking;
  const title =
    c.mode === 'pick'
      ? { Openings: 'Title', Endgames: 'EndgameTitle', Custom: 'Custom', Presets: 'Saved', Queue: 'Queue' }[
          c.library.tab
        ]
      : { opening: 'Title', endgame: 'EndgameTitle', custom: 'Custom' }[c.source.kind];
  const heading = t(c.review ? 'Review' : title);
  return h('main#opening-trainer', [
    h('div.ot-heading', [
      h('h1', heading),
      c.mode === 'pick' && !c.savedOnly
        ? button(
            '☆  ' + t('Saved') + '  ' + (c.saved.size + c.library.presets.length),
            () => c.tab('Presets'),
            '.ot-saved',
          )
        : null,
      pick || c.mode === 'setup' ? h('p', t(pick ? 'Intro' : 'Setup')) : null,
    ]),
    c.mode === 'pick' ? navigation(c) : null,
    h('div.ot-layout', [
      board(c),
      c.mode === 'pick'
        ? pick
          ? picker(c)
          : libraryView(c, c.savedOnly ? picker(c) : undefined)
        : c.mode === 'setup'
          ? settings(c)
          : session(c),
    ]),
  ]);
}

export async function initModule(pref: BoardPrefs) {
  let root: VNode | Element = document.getElementById('opening-trainer')!;
  const fetchTable = async (name: string) => {
    const res = await fetch(site.asset.url('nosweat/' + name + '.json'));
    if (!res.ok) throw new Error('Opening table unavailable');
    return res.json();
  };
  let book: OpeningBook;
  try {
    const [names, lines] = await Promise.all(['openings', 'opening-lines'].map(fetchTable));
    book = new OpeningBook(names, lines);
  } catch {
    patch(
      root,
      h('main#opening-trainer', [h('p', t('Error')), button(siteText.retry, () => location.reload())]),
    );
    return;
  }
  const c = new Trainer(book, redraw, pref);
  let last = c.mode;
  function redraw() {
    root = patch(root, view(c));
    // The tabs can shift the board without resizing it. Discard the old square coordinates.
    c.board.ground?.state.dom.bounds.clear();
    if (c.mode !== last && window.innerWidth <= 780)
      document
        .querySelector(c.mode === 'setup' ? '.ot-setup' : '.ot-left')
        ?.scrollIntoView({ block: 'nearest' });
    last = c.mode;
  }
  // Keep analysis positions in the fragment, out of HTTP requests and server logs.
  const entry = drillEntry(location);
  if (entry.tab === 'Custom') {
    c.library.tab = entry.tab;
    c.library.text = entry.fen;
    if (entry.fen.includes('/') && !/[\r\n]/.test(entry.fen)) c.custom();
    else {
      c.library.invalid = true;
      redraw();
    }
  } else if (entry.tab === 'Endgames') c.tab(entry.tab);
  else redraw();
  window.addEventListener('pagehide', e => {
    if (!e.persisted) c.stop();
  });
}
