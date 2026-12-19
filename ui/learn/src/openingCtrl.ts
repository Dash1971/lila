import { opposite, uciToMove } from '@lichess-org/chessground/util';
import { chessgroundDests } from 'chessops/compat';

import { encodeHistory, policy, position } from 'lib/nosweat/core';
import { loadEnginePreferences } from 'lib/nosweat/engineSettings';
import { loadBrowserMaia, type MaiaInference } from 'lib/nosweat/reviewMaia';
import { storage } from 'lib/storage';

import { advance, epd, initial, played, rehearsal, sample, type Line, type OpeningBook } from './openingBook';
import { OpeningReview } from './openingReview';

export class Trainer {
  mode: 'pick' | 'setup' | 'drill' | 'review' = 'pick';
  query = '';
  order = 'top';
  savedOnly = false;
  limit = 16;
  private readonly favorites = storage.make('mute.openingTrainer.saved');
  saved = new Set((this.favorites.get() || '').split('\n').filter(Boolean));
  choice!: Line;
  side: Color = 'white';
  orientation: Color = 'white';
  rating = 1600;
  length = 10;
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
  ) {}

  get current() {
    return this.review?.current ?? this.steps[this.steps.length - 1];
  }
  get count() {
    return played(this.steps, this.startPly, this.side);
  }
  get canPlay() {
    return (
      this.mode === 'pick' ||
      (this.mode === 'drill' && !this.busy && position(this.current.fen).turn === this.side)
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
  choose(line: Line) {
    this.searchSteps = this.steps;
    this.searchOrientation = this.orientation;
    this.choice = line;
    this.setup();
  }
  back() {
    this.stop();
    this.mode = 'pick';
    this.orientation = this.searchOrientation;
    this.steps = this.searchSteps;
    this.update();
  }
  setup() {
    this.stop();
    this.mode = 'setup';
    this.orientation = this.side;
    this.steps = this.choice.steps;
    this.update();
  }
  start() {
    this.stop();
    this.mode = 'drill';
    this.orientation = this.side;
    this.steps = this.replay ? [initial] : [...this.choice.steps];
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
    this.review = new OpeningReview(this.steps, this.startPly, this.side, this.rating, () => this.update());

    const lines = this.book.find(
      this.searchSteps[this.searchSteps.length - 1].fen,
      this.query,
      this.order,
      this.savedOnly ? this.saved : undefined,
    );
    this.nextLine = lines.length > 1 ? lines[(lines.indexOf(this.choice) + 1) % lines.length] : undefined;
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
  private progress() {
    const pos = position(this.current.fen);
    const repeated = this.steps.filter(s => epd(s.fen) === epd(this.current.fen)).length >= 3;
    if (this.count >= this.length || pos.isEnd() || repeated || pos.halfmoves >= 100) this.finish();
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
      let move = this.replay ? rehearsal(this.steps, this.choice) : undefined;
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
