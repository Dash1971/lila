import { opposite, uciToMove } from '@lichess-org/chessground/util';
import { chessgroundDests } from 'chessops/compat';

import { encodeHistory, policy, position } from 'lib/nosweat/core';
import { loadEnginePreferences } from 'lib/nosweat/engineSettings';
import { loadBrowserMaia, type MaiaInference } from 'lib/nosweat/reviewMaia';
import { storage } from 'lib/storage';

import { Library, t, type Tab } from './drillLibrary';
import { lineFromText, type Source, type Preset, type Round } from './drillSets';
import {
  advance,
  drillOutcome,
  initial,
  played,
  rehearsal,
  sample,
  type Line,
  type OpeningBook,
} from './openingBook';
import { OpeningReview } from './openingReview';

export class Trainer {
  mode: 'pick' | 'setup' | 'drill' | 'target' | 'review' = 'pick';
  query = '';
  order = 'top';
  savedOnly = false;
  limit = 16;
  private readonly favorites = storage.make('mute.openingTrainer.saved');
  saved = new Set((this.favorites.get() || '').split('\n').filter(Boolean));
  choice!: Line;
  readonly library: Library;
  source!: Source;
  get picking() {
    return this.mode === 'pick' && this.library.tab === 'Openings';
  }
  get preset(): Preset {
    const end = this.source.kind === 'endgame';
    return {
      source: this.source,
      rating: this.rating,
      side: end ? 'white' : this.side,
      length: end ? null : this.length,
      replay: !end && this.replay,
    };
  }
  side: Color = 'white';
  orientation: Color = 'white';
  rating = 1600;
  length: number | null = 10;
  private extended = false;
  endReason?: ReturnType<typeof drillOutcome>;
  get rehearsing() {
    return this.source.kind !== 'endgame' && this.replay;
  }
  get target() {
    return this.extended || this.source.kind === 'endgame' ? null : this.length;
  }
  replay = false;
  steps = [initial];
  private searchSteps = this.steps;
  private searchOrientation: Color = 'white';
  private startPly = 0;
  private generation = 0;
  private engine?: MaiaInference;
  busy = false;
  error = false;
  hint = '';
  promotion = '';
  ground?: CgApi;
  review?: OpeningReview;
  nextLine?: Line;

  constructor(
    readonly book: OpeningBook,
    readonly redraw: Redraw,
    readonly destination: boolean,
  ) {
    this.library = new Library(book);
  }

  get current() {
    return this.review?.current ?? this.steps[this.steps.length - 1];
  }
  get count() {
    return played(this.steps, this.startPly, this.side);
  }
  get canPlay() {
    return (
      this.picking || (this.mode === 'drill' && !this.busy && position(this.current.fen).turn === this.side)
    );
  }
  refreshBoard() {
    const pos = position(this.current.fen);
    const enabled = this.canPlay && !this.promotion;
    this.ground?.set({
      fen: this.current.fen,
      orientation: this.orientation,
      turnColor: pos.turn,
      check: pos.isCheck(),
      lastMove: this.current.uci ? uciToMove(this.current.uci) : undefined,
      movable: {
        free: false,
        color: enabled ? pos.turn : undefined,
        showDests: this.destination,
        dests: enabled ? chessgroundDests(pos) : new Map(),
        events: { after: this.onMove },
      },
    });
    const arrow = this.review?.best ?? this.hint;
    this.ground?.setAutoShapes(
      arrow ? [{ orig: arrow.slice(0, 2) as Key, dest: arrow.slice(2, 4) as Key, brush: 'green' }] : [],
    );
  }
  update() {
    this.refreshBoard();
    this.redraw();
  }
  toggle(line: Line) {
    if (!this.saved.delete(line.id)) this.saved.add(line.id);
    this.favorites.set([...this.saved].join('\n'));
    this.redraw();
  }
  resetList() {
    this.limit = 16;
    this.redraw();
    document.querySelector('.ot-results')?.scrollTo(0, 0);
  }
  jump(ply: number) {
    this.steps = this.steps.slice(0, ply + 1);
    this.promotion = '';
    this.refreshBoard();
    this.resetList();
  }
  flip() {
    this.orientation = opposite(this.orientation);
    this.update();
  }
  tab(tab: Tab) {
    if (this.picking) {
      this.searchSteps = this.steps;
      this.searchOrientation = this.orientation;
    }
    this.stop();
    this.mode = 'pick';
    const lib = this.library;
    lib.tab = tab;
    if (
      tab === 'Endgames' ||
      ((tab === 'Queue' || tab === 'Presets') && lib.list(tab).some(p => p.source.kind === 'endgame'))
    )
      void lib.load(() => {
        if (this.mode === 'pick' && !this.picking) this.preview();
      });
    this.preview();
  }
  preview() {
    const lib = this.library;
    if (lib.tab === 'Endgames' && lib.preview) {
      this.steps = [{ fen: lib.preview, uci: '', san: '' }];
      this.orientation = position(lib.preview).turn;
    } else {
      this.steps = this.picking ? this.searchSteps : [initial];
      this.orientation = this.picking ? this.searchOrientation : 'white';
    }
    this.update();
  }
  choose(line: Line) {
    if (this.picking) {
      this.searchSteps = this.steps;
      this.searchOrientation = this.orientation;
    }
    this.source = { kind: 'opening', id: line.id };
    this.choice = line;
    this.setup();
  }
  custom() {
    const lib = this.library;
    try {
      this.choice = lineFromText(lib.name.trim() || t('Custom'), lib.text);
    } catch {
      lib.invalid = true;
      this.redraw();
      return;
    }
    lib.invalid = false;
    this.source = { kind: 'custom', name: lib.name.trim(), text: this.choice.id };
    this.side = position(this.choice.steps[this.choice.steps.length - 1].fen).turn;
    this.replay = false;
    this.setup();
  }
  back() {
    this.tab(this.library.tab);
  }
  setup() {
    this.stop();
    this.library.clear();
    if (this.source.kind === 'endgame') {
      const { category, motif, traits } = this.source.filter;
      this.library.select(category, motif, traits);
      this.tab('Endgames');
      return;
    }
    this.mode = 'setup';
    this.orientation = this.side;
    this.steps = this.choice.steps;
    if (this.steps.length === 1) this.replay = false;
    this.update();
  }
  open({ preset, fen }: Round, edit = false) {
    const { source, rating, side, length, replay } = preset;
    this.source = source;
    this.rating = rating;
    if (source.kind === 'endgame') {
      if (edit) {
        this.setup();
        return;
      }
      if (!fen) return;
      this.side = position(fen).turn;
      this.choice = lineFromText(this.library.label(source), fen);
    } else {
      this.side = side;
      this.length = length;
      this.replay = replay;
      this.choice =
        source.kind === 'opening'
          ? this.book.named.get(source.id)!
          : lineFromText(this.library.label(source), source.text);
    }
    if (edit) this.setup();
    else this.start();
  }
  begin(series: Preset[], preview?: string) {
    const first = this.library.begin(series, preview);
    if (first) this.open(first);
  }
  next() {
    const next = this.library.next();
    if (next) this.open(next);
  }
  rewindPly() {
    if (this.busy || (this.mode !== 'drill' && this.mode !== 'target')) return -1;
    for (let i = this.steps.length - 2; i >= this.startPly; --i) if (this.rewindable(i)) return i;
    return -1;
  }
  rewindable(i: number) {
    return (
      (this.mode === 'drill' || this.mode === 'target') &&
      !this.busy &&
      i >= this.startPly &&
      i < this.steps.length - 1 &&
      this.steps[i].fen.split(' ')[1] === this.side[0]
    );
  }
  rewind(i: number) {
    if (!this.rewindable(i)) return;
    this.steps = this.steps.slice(0, i + 1);
    this.hint = this.promotion = '';
    this.error = false;
    this.mode = 'drill';
    this.progress();
  }
  start() {
    this.stop();
    this.mode = 'drill';
    this.extended = false;
    this.endReason = undefined;
    this.orientation = this.side;
    this.steps = this.rehearsing ? [this.choice.steps[0]] : [...this.choice.steps];
    this.startPly = this.steps.length - 1;
    this.progress();
  }
  stop() {
    this.review?.stop();
    this.review = undefined;
    this.generation++;
    this.engine?.release();
    this.engine = undefined;
    this.busy = this.error = false;
    this.hint = this.promotion = '';
  }
  finish() {
    this.stop();
    this.mode = 'review';
    this.review = new OpeningReview(
      this.steps,
      this.startPly,
      this.side,
      this.rating,
      () => this.update(),
      this.endReason,
    );

    const lines = this.book.find(
      this.searchSteps[this.searchSteps.length - 1].fen,
      this.query,
      this.order,
      this.savedOnly ? this.saved : undefined,
    );
    this.nextLine =
      this.source.kind === 'opening' && lines.length > 1
        ? lines[(lines.indexOf(this.choice) + 1) % lines.length]
        : undefined;
    this.review.run();
    this.update();
  }
  private readonly onMove = (from: Key, to: Key) => {
    if (!this.canPlay || this.promotion) return;
    const uci = from + to;
    if ((to[1] === '1' || to[1] === '8') && this.ground?.state.pieces.get(to)?.role === 'pawn') {
      this.promotion = uci;
      this.update();
    } else this.play(uci);
  };
  play(uci: string) {
    this.promotion = this.hint = '';
    this.error = false;
    const step = advance(position(this.current.fen), uci);
    this.steps.push(step);
    if (this.mode === 'pick') {
      this.refreshBoard();
      this.resetList();
    } else this.progress();
  }
  playOn() {
    if (this.mode !== 'target') return;
    this.extended = true;
    this.mode = 'drill';
    this.progress();
  }
  private progress() {
    const pos = position(this.current.fen);
    this.endReason = drillOutcome(pos, this.steps, this.count, this.target);
    if (this.endReason === 'target') {
      this.mode = 'target';
      this.update();
    } else if (this.endReason) this.finish();
    else if (pos.turn !== this.side) void this.request(false);
    else this.update();
  }
  async request(hint: boolean) {
    if (this.busy || this.mode !== 'drill') return;
    const generation = ++this.generation;
    this.busy = true;
    this.error = false;
    this.update();
    try {
      let move = this.rehearsing ? rehearsal(this.steps, this.choice) : undefined;
      if (!move) {
        const prefs = loadEnginePreferences();
        if (!this.engine) {
          const engine = await loadBrowserMaia(prefs.model);
          if (generation !== this.generation) {
            engine.release();
            return;
          }
          this.engine = engine;
        }
        const tokens = encodeHistory(
          this.steps.map(s => s.fen),
          prefs.history,
        );
        const logits = await this.engine.predict({
          tokens,
          selfElo: this.rating,
          opponentElo: this.rating,
          includeValue: false,
        });
        if (generation !== this.generation) return;
        const moves = policy(this.current.fen, logits);
        move = hint ? moves[0].uci : sample(moves);
      }
      if (!hint) await new Promise(resolve => setTimeout(resolve, 320));
      if (generation !== this.generation) return;
      this.busy = false;
      if (hint) {
        this.hint = move;
        this.update();
      } else this.play(move);
    } catch {
      if (generation !== this.generation) return;
      this.stop();
      this.error = true;
      this.update();
    }
  }
}
