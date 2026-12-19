import { encodeHistory, policy, position } from 'lib/nosweat/core';
import { loadEnginePreferences, maiaRatings } from 'lib/nosweat/engineSettings';
import { MaiaLab } from 'lib/nosweat/maiaLab';
import { ReviewFish } from 'lib/nosweat/reviewFish';
import { loadBrowserMaia } from 'lib/nosweat/reviewMaia';
import type { ReviewLine } from 'lib/nosweat/searchSnapshots';

import { decisions, styleMatch, summary, type Decision } from './drillScores';
import { advance, drillOutcome, initial, notation, type Step } from './openingBook';

export const analysisUrl = (steps: Step[], side: Color) =>
  '/analysis/pgn/' +
  encodeURIComponent(
    ((steps[0].fen === initial.fen ? '' : '[FEN "' + steps[0].fen + '"]\n\n') + notation(steps)).replaceAll(
      ' ',
      '_',
    ),
  ) +
  '?color=' +
  side;

export class OpeningReview {
  readonly turns: Decision[];
  readonly evaluations = new Map<number, ReviewLine>();
  readonly first: number;
  readonly last: number;
  ply: number;
  maiaFailed = false;
  fishFailed = false;
  playing = false;
  private timer?: number;
  private readonly prefs = loadEnginePreferences();
  private readonly fish = new ReviewFish(() => {});
  private readonly cancel = new AbortController();
  private active?: Decision;
  private readonly lab = new MaiaLab({
    snapshot: () => {
      const turn = this.active;
      if (!turn || this.cancel.signal.aborted) return undefined;
      return {
        key: String(turn.ply),
        fen: this.steps[turn.ply].fen,
        orientation: this.side,
        model: 'Maia-3 ' + this.prefs.model.toUpperCase(),
        history: this.prefs.history,
        rating: this.rating,
        drillMove: turn.played.uci,
        byRating: turn.byRating,
        scores: turn.scores,
        busy: turn.byRating.size < maiaRatings.length || !turn.scores.size,
        failed:
          (this.maiaFailed && turn.byRating.size < maiaRatings.length) ||
          (this.fishFailed && !turn.scores.size),
      };
    },
    start: () => {},
    stop: () => {
      this.active = undefined;
    },
    hover: () => {},
    explore: uci => {
      const line = this.steps.slice(0, this.ply + 1);
      line.push(advance(position(this.steps[this.ply].fen), uci));
      window.open(analysisUrl(line, this.side), '_blank', 'noopener');
    },
  });
  constructor(
    readonly steps: Step[],
    start: number,
    readonly side: Color,
    readonly rating: number,
    private readonly update: Redraw,
    readonly ending?: ReturnType<typeof drillOutcome>,
  ) {
    this.turns = decisions(steps, start, side);
    this.last = steps.length - 1;
    this.first = this.turns[0]?.ply ?? this.last;
    this.ply = this.first;
  }
  get match() {
    return styleMatch(this.turns, maiaRatings);
  }
  get report() {
    return summary(this.turns, this.rating, this.side === 'white');
  }
  get current() {
    return this.steps[this.ply];
  }
  get decision() {
    return this.turns.find(turn => turn.ply === this.ply || turn.ply + 1 === this.ply);
  }
  get best() {
    return this.decision?.ply === this.ply ? this.evaluations.get(this.ply)?.moves[0] : undefined;
  }
  open(turn: Decision) {
    this.seek(turn.ply);
    this.active = turn;
    void this.lab.open();
  }
  seek(ply: number) {
    this.pause();
    this.ply = Math.max(0, Math.min(this.last, ply));
    this.update();
  }
  private pause() {
    this.playing = false;
    window.clearInterval(this.timer);
  }
  toggle() {
    if (this.playing) this.pause();
    else {
      if (this.ply === this.last) this.ply = this.first;
      this.playing = true;
      this.timer = window.setInterval(() => {
        this.ply++;
        if (this.ply >= this.last) this.pause();
        this.update();
      }, 1100);
    }
    this.update();
  }
  stop() {
    this.pause();
    this.cancel.abort();
    this.lab.close();
    this.fish.destroy();
  }
  run() {
    if (!this.turns.length) return;
    void this.evaluate();
    void this.sample();
  }
  private publish() {
    if (this.cancel.signal.aborted) return;
    this.update();
    if (this.active) this.lab.redraw();
  }
  private async evaluate() {
    const { signal } = this.cancel;
    try {
      for (let ply = this.first; ply <= this.last; ply++) {
        // A terminal board has no next move to search. Repetition is history-dependent.
        if (ply === this.last && this.ending && this.ending !== 'target') {
          this.evaluations.set(
            ply,
            this.ending === 'checkmate' ? { mate: 0, moves: [] } : { cp: 0, moves: [] },
          );
          this.publish();
          break;
        }
        const turn = this.turns.find(t => t.ply === ply);
        // Full depth-12 candidate coverage on player turns doubles as Lab input.
        const { current } = await this.fish.search(this.steps[ply].fen, [], signal, 12, 0, undefined, 1, {
          allRoots: !!turn,
        });
        if (signal.aborted) return;
        if (current.depth < 12) throw new Error('Incomplete review');
        this.evaluations.set(ply, current.lines[0]);
        if (turn)
          for (const line of current.lines)
            turn.scores.set(line.moves[0], { score: line, depth: current.depth });
        this.publish();
      }
    } catch {
      this.fishFailed = true;
      this.publish();
    } finally {
      this.fish.destroy();
    }
  }
  private async sample() {
    const { signal } = this.cancel;
    try {
      const client = await loadBrowserMaia(this.prefs.model);
      try {
        for (const turn of this.turns) {
          const tokens = encodeHistory(
            this.steps.slice(0, turn.ply + 1).map(s => s.fen),
            this.prefs.history,
          );
          for (const rating of maiaRatings) {
            if (signal.aborted) return;
            const logits = await client.predict({
              tokens,
              selfElo: rating,
              opponentElo: rating,
              includeValue: false,
            });
            if (signal.aborted) return;
            turn.byRating.set(rating, policy(this.steps[turn.ply].fen, logits));
          }
          this.publish();
        }
      } finally {
        client.release();
      }
    } catch {
      this.maiaFailed = true;
      this.publish();
    }
  }
}
