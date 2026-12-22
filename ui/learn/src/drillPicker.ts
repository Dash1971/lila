import { h, type VNode } from 'snabbdom';

import { categoryName, motifName, t, tabs } from './drillLibrary';
import { buckets, same, type Preset } from './drillSets';
import type { Trainer } from './openingCtrl';

const action = (text: string, click: () => void, cls = '', disabled = false) =>
  h('button' + cls, { on: { click }, attrs: { disabled } }, text);

export function navigation(c: Trainer) {
  const lib = c.library;
  return h('div.ot-tabs', [
    ...tabs.map(tab =>
      h(
        'button',
        { attrs: { 'aria-pressed': String(lib.tab === tab) }, on: { click: () => c.tab(tab) } },
        tab === 'Openings' ? i18n.site.openings : t(tab),
      ),
    ),
    lib.queue.length
      ? h(
          'button.ot-queue',
          {
            attrs: { 'aria-pressed': String(lib.tab === 'Queue') },
            on: { click: () => c.tab('Queue') },
          },
          t('Queue') + ' (' + lib.queue.length + ')',
        )
      : null,
  ]);
}

export function rating(c: Trainer) {
  return h('label.ot-field', [
    h('strong', [i18n.site.muteLabRating, h('span', String(c.rating))]),
    h('input', {
      attrs: { type: 'range', min: 600, max: 2600, step: 100 },
      props: { value: String(c.rating) },
      on: {
        input: (e: Event) => {
          c.rating = Number((e.target as HTMLInputElement).value);
          c.redraw();
        },
      },
    }),
    h('div.ot-scale', [h('span', '600'), h('span', '2600')]),
  ]);
}

export function saveButtons(c: Trainer, p: Preset) {
  const lib = c.library;
  return h(
    'div.ot-actions.ot-save',
    (['Presets', 'Queue'] as const).map(list => {
      const rows = lib.list(list);
      const stored = rows.some(row => same(row, p));
      const full = rows.length >= 24 && !stored;
      return action(
        full
          ? t(list) + ' (24/24)'
          : list === 'Queue'
            ? t(stored ? 'Unqueue' : 'AddQueue')
            : t(stored ? 'RemoveSetup' : 'SaveSetup'),
        () => {
          lib.toggle(list, p);
          c.redraw();
        },
        '.ot-back',
        full,
      );
    }),
  );
}

function custom(c: Trainer) {
  const lib = c.library;
  return [
    h('label.ot-field', [
      h('strong', t('Name')),
      h('input.ot-input', {
        attrs: { maxlength: 80 },
        props: { value: lib.name },
        on: {
          input: (e: Event) => {
            lib.name = (e.target as HTMLInputElement).value;
          },
        },
      }),
    ]),
    h('label.ot-field', [
      h('strong', t('Paste')),
      h('textarea.ot-input', {
        attrs: { rows: 6, spellcheck: 'false', maxlength: 32000 },
        props: { value: lib.text },
        on: {
          input: (e: Event) => {
            lib.text = (e.target as HTMLTextAreaElement).value;
          },
        },
      }),
    ]),
    lib.invalid ? h('p.ot-invalid', { attrs: { role: 'alert' } }, t('Invalid')) : null,
    h('p', t('Local')),
    action(t('Settings') + ' →', () => c.custom(), '.ot-primary'),
  ];
}

function select(
  title: string,
  values: string[],
  label: (id: string) => string,
  selected: string,
  change: (v: string) => void,
) {
  return h('label.ot-field', [
    h('strong', title),
    h(
      'select.ot-input',
      { on: { change: (e: Event) => change((e.target as HTMLSelectElement).value) } },
      values.map(v => h('option', { attrs: { value: v, selected: selected === v } }, label(v))),
    ),
  ]);
}

function endgames(c: Trainer) {
  const lib = c.library;
  const { category, motif, traits } = lib.filter;
  const options = [...buckets(lib.data, lib.filter).keys()];
  const p: Preset = {
    source: { kind: 'endgame', filter: lib.filter },
    side: 'white',
    rating: c.rating,
    length: null,
    replay: false,
  };
  return [
    select(t('Endgames'), Object.keys(lib.data), categoryName, category, v => {
      lib.select(v, '');
      c.preview();
    }),
    select(
      t('Material'),
      ['', ...Object.keys(lib.data[category])],
      v => (v ? motifName(v) : t('Any')),
      motif,
      v => {
        lib.select(category, v);
        c.preview();
      },
    ),
    options.length > 1
      ? h(
          'div.ot-traits',
          options.map(key =>
            h('label.ot-replay', { key }, [
              h('input', {
                attrs: { type: 'checkbox', disabled: traits.length === 1 && traits.includes(key) },
                props: { checked: traits.includes(key) },
                on: {
                  change: () => {
                    lib.select(
                      category,
                      motif,
                      traits.includes(key) ? traits.filter(v => v !== key) : [...traits, key].sort(),
                    );
                    c.preview();
                  },
                },
              }),
              t(key),
            ]),
          ),
        )
      : null,
    h('div.ot-tag', [
      h('span', t('Positions') + ' · ' + lib.positions.length.toLocaleString(document.documentElement.lang)),
      lib.positions.length > 1
        ? action(
            t('Shuffle'),
            () => {
              const i = lib.positions.indexOf(lib.preview);
              lib.preview =
                lib.positions[
                  (i + 1 + Math.floor(Math.random() * (lib.positions.length - 1))) % lib.positions.length
                ];
              c.preview();
            },
            '.ot-back',
          )
        : null,
    ]),
    rating(c),
    h('p', t('ToMove')),
    saveButtons(c, p),
    action('▷  ' + t('Start'), () => c.begin([p], lib.preview), '.ot-primary', !lib.preview),
  ];
}

export function libraryView(c: Trainer, openings?: VNode) {
  const lib = c.library;
  const tab = lib.tab;
  if (tab === 'Custom') return h('section.ot-setup.ot-custom', custom(c));
  if (lib.loading || lib.failed)
    return h('section.ot-setup', [lib.failed ? action(i18n.site.retry, () => c.tab(tab)) : h('p', '…')]);
  if (tab === 'Endgames') return h('section.ot-setup.ot-endgames', endgames(c));
  if (tab === 'Openings') return null;
  const rows = lib.list(tab);
  return h('section.ot-setup.ot-library', [
    tab === 'Presets' ? h('strong', t('Presets') + ' (' + rows.length + ')') : null,
    h('p', t(tab === 'Queue' ? 'QueueHelp' : 'PresetHelp')),
    tab === 'Queue' && rows.length
      ? action(t('RunQueue'), () => c.begin(rows.slice()), '.ot-primary.ot-run')
      : null,
    ...rows.map(p => {
      const source = p.source;
      const end = source.kind === 'endgame';
      return h('div.ot-entry', [
        h('strong', lib.label(source)),
        h(
          'p',
          [
            'Maia ' + p.rating,
            end ? source.filter.traits.map(t).join(', ') : i18n.site[p.side],
            end ? '' : String(p.length ?? '∞'),
            p.replay ? t('Replay') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        source.kind === 'custom' ? h('p.ot-line-text', source.text) : null,
        h('div.ot-actions', [
          action(t('Start'), () => c.begin([p]), '.ot-back'),
          action(t('Settings'), () => c.open({ preset: p }, true), '.ot-back'),
          tab === 'Presets'
            ? action(
                t(lib.queue.some(q => same(q, p)) ? 'Unqueue' : 'AddQueue'),
                () => {
                  lib.toggle('Queue', p);
                  c.redraw();
                },
                '.ot-back',
                lib.queue.length >= 24 && !lib.queue.some(q => same(q, p)),
              )
            : null,
          action(i18n.site.delete, () => {
            lib.toggle(tab, p);
            if (tab === 'Queue' && !lib.queue.length) c.tab('Openings');
            else c.redraw();
          }),
        ]),
      ]);
    }),
    openings ?? null,
  ]);
}
