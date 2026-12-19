import { storage, tempStorage } from 'lib/storage';

import {
  buckets,
  cycle,
  lineFromText,
  pool,
  same,
  type Endgames,
  type Filter,
  type Preset,
  type Round,
  type Source,
} from './drillSets';
import type { OpeningBook } from './openingBook';

export const tabs = ['Openings', 'Endgames', 'Custom', 'Presets', 'Queue'] as const;
export type Tab = (typeof tabs)[number];
export const t = (key: string) =>
  (i18n.site as unknown as Record<string, string>)[
    'muteTrainer' + key.replace(/(^|_)([a-z])/g, (_, _prefix: string, letter: string) => letter.toUpperCase())
  ];
export const categoryName = (category: string) => t(category.split(' ')[0].replace('-', ''));
export const motifName = (motif: string) =>
  motif.startsWith('pawn_only_subtype__') ? t(motif.slice(19)) : motif;
export const filterName = (filter: Filter) =>
  [categoryName(filter.category), motifName(filter.motif)].filter(Boolean).join(' · ');
const stores = { Presets: storage.make('mute.drills.saved'), Queue: tempStorage.make('mute.drills.queue') };
type List = keyof typeof stores;
export class Library {
  tab: Tab = 'Openings';
  get backLabel() {
    return t(this.tab === 'Openings' ? 'Back' : this.tab);
  }
  name = '';
  text = '';
  invalid = false;
  failed = false;
  loading = false;
  data: Endgames = {};
  filter: Filter = { category: 'Rook Endgames', motif: '', traits: [] };
  positions: string[] = [];
  preview = '';
  presets: Preset[] = [];
  queue: Preset[] = [];
  private series: Preset[] = [];
  private rounds: Round[] = [];
  private current?: Round;

  constructor(readonly book: OpeningBook) {
    this.presets = this.read('Presets');
    this.queue = this.read('Queue');
  }
  private read(list: List): Preset[] {
    try {
      const rows: Preset[] = JSON.parse(stores[list].get() ?? '[]');
      return rows.slice(0, 24).filter(({ source, rating, side, length, replay }) => {
        if (
          !Number.isInteger(rating) ||
          rating < 600 ||
          rating > 2600 ||
          rating % 100 ||
          !['white', 'black'].includes(side) ||
          typeof replay !== 'boolean' ||
          !(length === null || (Number.isInteger(length) && length >= 5 && length <= 20))
        )
          return false;
        if (source.kind === 'opening') return this.book.named.has(source.id);
        if (source.kind === 'custom')
          return typeof source.name === 'string' && !!lineFromText(source.name, source.text);
        return (
          source.kind === 'endgame' &&
          typeof source.filter.category === 'string' &&
          typeof source.filter.motif === 'string' &&
          Array.isArray(source.filter.traits)
        );
      });
    } catch {
      return [];
    }
  }
  list(list: List) {
    return list === 'Queue' ? this.queue : this.presets;
  }
  toggle(list: List, preset: Preset) {
    const rows = this.list(list);
    const i = rows.findIndex(p => same(p, preset));
    if (i !== -1) rows.splice(i, 1);
    else if (rows.length < 24) rows.push(preset);
    stores[list].set(JSON.stringify(rows));
  }
  label(source: Source) {
    if (source.kind === 'custom') return source.name || t('Custom');
    if (source.kind === 'opening') return this.book.named.get(source.id)!.name;
    return filterName(source.filter);
  }
  async load(redraw: Redraw) {
    if (this.loading || Object.keys(this.data).length) return;
    this.loading = true;
    this.failed = false;
    try {
      const res = await fetch(site.asset.url('nosweat/endgames.json'));
      if (!res.ok) throw new Error('Endgames unavailable');
      this.data = await res.json();
      this.select(this.filter.category, '');
    } catch {
      this.failed = true;
    }
    this.loading = false;
    redraw();
  }
  select(category: string, motif: string, traits?: string[]) {
    const filter = { category, motif, traits: traits ?? [] };
    if (!traits) filter.traits = [...buckets(this.data, filter).keys()].sort();
    this.filter = filter;
    this.positions = pool(this.data, filter);
    this.preview = this.positions[Math.floor(Math.random() * this.positions.length)] ?? '';
  }
  hasNext = false;
  clear() {
    this.hasNext = false;
    this.series = [];
    this.rounds = [];
    this.current = undefined;
  }
  begin(series: Preset[], preview?: string) {
    this.clear();
    this.series = series;
    this.rounds = cycle(series, this.data);
    this.hasNext = this.rounds.length > 1;
    if (preview) {
      const index = this.rounds.findIndex(r => r.fen === preview);
      if (index !== -1) this.rounds.unshift(...this.rounds.splice(index, 1));
    }
    return this.next();
  }
  next() {
    if (!this.rounds.length) this.rounds = cycle(this.series, this.data, this.current);
    this.current = this.rounds.shift();
    return this.current;
  }
}
