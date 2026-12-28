import { h } from 'snabbdom';

import { candidateWhiteCp } from 'lib/nosweat/candidateQuality';
import { san, scoreText } from 'lib/nosweat/core';
import { labText } from 'lib/nosweat/maiaLabI18n';

import type { Decision } from './drillScores';
import { moveNumber } from './openingBook';
import type { Trainer } from './openingCtrl';
import { analysisUrl, type OpeningReview } from './openingReview';

const t = (key: string) => (i18n.site as unknown as Record<string, string>)['muteTrainer' + key];
const qualityText = (q: string) =>
  ({
    excellent: t('Excellent'),
    good: labText('LabGood'),
    inaccuracy: i18n.site.inaccuracy,
    blunder: labText('LabBlunder'),
  })[q];
const percent = (value: number) =>
  value.toLocaleString(document.documentElement.lang, { style: 'percent', maximumFractionDigits: 1 });
const move = (r: OpeningReview, ply: number) =>
  ply ? moveNumber(r.steps[ply - 1], true) + r.steps[ply].san : t('Initial');
const action = (label: string, click: () => void, cls = '') => h('button' + cls, { on: { click } }, label);
const lab = (r: OpeningReview, d: Decision) => action(labText('LabTitle'), () => r.open(d), '.ot-lab');

export function controls(r: OpeningReview) {
  return h('div.ot-controls', [
    h(
      'button.ot-prev',
      {
        attrs: { 'aria-label': t('Before'), title: t('Before'), disabled: !r.ply },
        on: { click: () => r.seek(r.ply - 1) },
      },
      '‹',
    ),
    action(r.playing ? i18n.site.pause : t('Playback'), () => r.toggle()),
    h(
      'button.ot-next',
      {
        attrs: { 'aria-label': t('After'), title: t('After'), disabled: r.ply === r.last },
        on: { click: () => r.seek(r.ply + 1) },
      },
      '›',
    ),
  ]);
}

function graph(r: OpeningReview) {
  const n = r.last - r.first;
  const points = [...r.evaluations].map(([ply, line]) => {
    const cp = candidateWhiteCp(line, r.steps[ply].fen.split(' ')[1] === 'w')!;
    return {
      ply,
      x: 6 + (488 * (ply - r.first)) / n,
      y: 48 - 43 * Math.tanh(cp / 400),
      label: move(r, ply) + ' · ' + (line.mate === 0 ? i18n.site.checkmate : scoreText(line)),
    };
  });
  const selected = points.find(p => p.ply === r.ply);
  const { grades } = r.report;
  return h('div.ot-chart', [
    h('div.ot-tag', [h('strong', labText('LabEvaluation')), h('span', selected?.label ?? move(r, r.ply))]),
    h('svg', { attrs: { viewBox: '0 0 500 96', role: 'group', 'aria-label': t('Evaluate') } }, [
      h('line', { attrs: { x1: 0, x2: 500, y1: 48, y2: 48, stroke: 'currentColor', opacity: 0.35 } }),
      h('polyline', {
        attrs: {
          points: points.map(p => p.x + ',' + p.y).join(' '),
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 2,
        },
      }),
      selected
        ? h('line', {
            attrs: {
              x1: selected.x,
              x2: selected.x,
              y1: 0,
              y2: 96,
              stroke: 'currentColor',
              'stroke-dasharray': '3 3',
            },
          })
        : h('g'),
      ...points.map(({ x, y, ply, label }, i) => {
        const select = () => r.seek(ply);
        const quality = grades.find(g => g.turn.ply + 1 === ply)?.quality;
        const start = i ? x - 244 / n : 0;
        return h(
          'g',
          {
            class: { [quality ?? 'neutral']: true },
            attrs: {
              tabindex: 0,
              role: 'button',
              'aria-label': label,
              'aria-pressed': String(r.ply === ply),
            },
            on: {
              click: select,
              keydown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  select();
                }
              },
            },
          },
          [
            h('title', label),
            h('circle', { attrs: { cx: x, cy: y, r: r.ply === ply ? 5 : 3.4, fill: 'currentColor' } }),
            h('rect', {
              attrs: {
                x: start,
                y: 0,
                width: (ply === r.last ? 500 : x + 244 / n) - start,
                height: 96,
                fill: 'transparent',
              },
            }),
          ],
        );
      }),
    ]),
    h('p', t('Evaluate')),
  ]);
}

function style(r: OpeningReview) {
  const match = r.match;
  return h('div.ot-style', [
    h('div.ot-tag', [
      h('strong', t('Match')),
      h(
        'strong.ot-rating',
        match
          ? String(match.best.rating)
          : r.maiaFailed
            ? '—'
            : r.turns.filter(d => d.byRating.size === 21).length + ' / ' + r.turns.length,
      ),
    ]),
    match
      ? h(
          'div.ot-bars',
          match.distribution.map(({ rating, score }) => {
            const label = 'Maia ' + rating + ' · ' + t('StyleScore') + ' ' + percent(score);
            return h(
              'span',
              {
                class: { peak: rating === match.best.rating },
                attrs: { tabindex: 0, title: label, 'aria-label': label },
              },
              [
                h(
                  'svg',
                  { attrs: { viewBox: '0 0 10 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' } },
                  [
                    h('rect', {
                      attrs: {
                        x: 0,
                        y: 100 - 100 * score,
                        width: 10,
                        height: 100 * score,
                        fill: 'currentColor',
                      },
                    }),
                  ],
                ),
              ],
            );
          }),
        )
      : null,
    match ? h('div.ot-scale', ['600', h('span', '1600'), '2600']) : null,
    h('p', t('Explain')),
  ]);
}

export function review(c: Trainer, r: OpeningReview) {
  const { critical, accuracy, grades } = r.report;
  const next = c.nextLine;
  const d = r.decision;
  const best = d && r.evaluations.get(d.ply)?.moves[0];
  const selected = grades.find(g => g.turn === d);
  const failed = r.maiaFailed || r.fishFailed;
  return h('section.ot-setup.ot-review', [
    h('div.ot-actions', [
      action('← ' + c.library.backLabel, () => c.back(), '.ot-back'),
      action(t('Settings'), () => c.setup(), '.ot-back'),
      c.steps.length > 1
        ? h(
            'a',
            { attrs: { href: analysisUrl(c.steps, c.side), target: '_blank', rel: 'noopener' } },
            i18n.site.analysis + ' ↗',
          )
        : null,
    ]),
    h('div.ot-tag', [h('strong', c.choice.name), h('span', i18n.site[c.side] + ' · Maia ' + c.rating)]),
    c.endReason ? h('p.ot-end', c.endReason === 'target' ? t('Reached') : i18n.site[c.endReason]) : null,
    !r.turns.length
      ? h('p', t('EmptyReview'))
      : h('div.ot-summary', [
          h('span', [t('YourMoves') + ' ', h('strong', String(r.turns.length))]),
          h('span', [t('Accuracy') + ' ', h('strong', accuracy !== undefined ? percent(accuracy) : '—')]),
          failed
            ? null
            : accuracy === undefined
              ? h(
                  'span',
                  { attrs: { role: 'status' } },
                  labText('LabPending') + ' ' + grades.length + '/' + r.turns.length,
                )
              : null,
        ]),
    failed
      ? h('div.ot-tag', { attrs: { role: 'alert' } }, [
          t('ReviewError') +
            ' · ' +
            [r.maiaFailed ? 'Maia' : '', r.fishFailed ? 'Stockfish' : ''].filter(Boolean).join(', '),
          action(i18n.site.retry, () => c.finish(), '.ot-back'),
        ])
      : null,
    r.turns.length ? graph(r) : null,
    d
      ? h('div.ot-choice', [
          h('strong', move(r, d.ply + 1)),
          selected ? h('span.' + selected.quality, qualityText(selected.quality)) : null,
          best ? h('span', t('Best') + ' ' + san(r.steps[d.ply].fen, best)) : null,
          lab(r, d),
        ])
      : null,
    r.turns.length ? style(r) : null,
    r.turns.length
      ? h('div.ot-critical', [
          h('strong', t('Critical')),
          ...critical.map(({ turn, quality, probability }) =>
            h('div.ot-decision', { key: turn.ply, class: { active: turn === d } }, [
              h('button', { on: { click: () => r.seek(turn.ply) } }, [
                h('strong', move(r, turn.ply + 1)),
                h('span.' + quality, qualityText(quality)),
                h(
                  'span',
                  'Maia ' +
                    (probability > 0 && probability < 0.001 ? '<' + percent(0.001) : percent(probability)),
                ),
              ]),
              lab(r, turn),
            ]),
          ),
          !critical.length && accuracy !== undefined ? h('p', t('None')) : null,
        ])
      : null,
    h('div.ot-actions', [
      action(t('Again'), () => c.start(), '.ot-primary'),
      c.library.hasNext
        ? action(t('NextDrill') + ' →', () => c.next(), '.ot-back.ot-next')
        : next
          ? action(
              t('NextLine') + ' →',
              () => {
                c.choose(next);
              },
              '.ot-back',
            )
          : null,
    ]),
  ]);
}
