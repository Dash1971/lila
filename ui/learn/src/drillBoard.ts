import { Chessground } from '@lichess-org/chessground';
import type { MoveMetadata, SetPremoveMetadata } from '@lichess-org/chessground/types';
import { opposite, uciToMove } from '@lichess-org/chessground/util';
import type { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { roleToChar } from 'chessops/util';

import resizeHandle from 'lib/chessgroundResize';
import { isSafari } from 'lib/device';
import { endgameShapes } from 'lib/game/endgame';
import { PromotionCtrl } from 'lib/game/promotion';
import { position } from 'lib/nosweat/core';
import { type AutoQueen, Coords, MoveEvent, ShowResizeHandle } from 'lib/prefs';
import { storage } from 'lib/storage';

import { Premove } from '../../round/src/premove';
import { PremoveSequence, type QueuedMove } from '../../round/src/premoveSequence';
import type { Trainer } from './openingCtrl';

export interface BoardPrefs {
  animationDuration: number;
  autoQueen: AutoQueen;
  coords: Coords;
  destination: boolean;
  enablePremove: boolean;
  highlight: boolean;
  is3d: boolean;
  moveEvent: MoveEvent;
  resizeHandle: ShowResizeHandle;
  rookCastle: boolean;
}

const uci = ({ orig, dest, promotion }: QueuedMove) => orig + dest + (promotion ? roleToChar(promotion) : '');

export class DrillBoard {
  ground?: CgApi;
  readonly promotion: PromotionCtrl;
  private readonly plan = new PremoveSequence();
  private readonly stacked = storage.boolean('nosweat.stackedPremoves').getOrDefault(true);
  choosing = false;

  constructor(
    private readonly ctrl: Trainer,
    private readonly pref: BoardPrefs,
  ) {
    this.promotion = new PromotionCtrl(
      f => this.ground && f(this.ground),
      this.cancel,
      ctrl.redraw,
      undefined,
      pref.autoQueen,
    );
  }

  mount(el: HTMLElement) {
    const pref = this.pref;
    const premove = new Premove('standard', pref.rookCastle);
    this.ground = Chessground(el, {
      fen: this.ctrl.current.fen,
      orientation: this.ctrl.orientation,
      coordinates: pref.coords !== Coords.Hidden,
      coordinatesOnSquares: pref.coords === Coords.All,
      addPieceZIndex: pref.is3d,
      addDimensionsCssVarsTo: el.parentElement!,
      touchIgnoreRadius: 1,
      jsHover: isSafari(),
      highlight: { lastMove: pref.highlight, check: pref.highlight },
      animation: { enabled: true, duration: pref.animationDuration },
      draggable: { enabled: pref.moveEvent !== MoveEvent.Click, showGhost: pref.highlight },
      selectable: { enabled: pref.moveEvent !== MoveEvent.Drag },
      movable: { free: false, showDests: pref.destination, rookCastle: pref.rookCastle },
      premovable: {
        showDests: pref.destination,
        additionalPremoveRequirements: ctx => this.stacked || premove.additionalPremoveRequirements(ctx),
      },
      drawable: { enabled: true, defaultSnapToValidMove: storage.boolean('arrow.snap').getOrDefault(true) },
      disableContextMenu: true,
      events: {
        insert: elements => {
          elements.board.addEventListener('contextmenu', this.cancel);
          if (pref.resizeHandle !== ShowResizeHandle.Never)
            resizeHandle(elements, ShowResizeHandle.Always, 0);
        },
      },
    });
    document.addEventListener('keydown', this.escape);
    window.addEventListener('pagehide', this.cancel);
    this.sync();
  }

  destroy() {
    document.removeEventListener('keydown', this.escape);
    window.removeEventListener('pagehide', this.cancel);
    this.ground?.destroy();
    this.ground = undefined;
  }
  private readonly escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) this.cancel();
  };
  private readonly cancel = () => {
    this.clear();
    this.sync();
    this.ctrl.redraw();
  };
  clear() {
    this.plan.clear();
    this.choosing = false;
    this.ground?.cancelMove();
    this.promotion.dismiss();
  }

  private readonly submit = (orig: Key, dest: Key, promotion?: Role) => {
    this.choosing = false;
    this.promotion.cancelPrePromotion();
    this.ctrl.play(uci({ orig, dest, promotion }));
  };

  private after(orig: Key, dest: Key, meta: MoveMetadata) {
    if (!this.ctrl.canPlay) return;
    this.choosing = true;
    if (!this.promotion.start(orig, dest, { submit: this.submit }, meta)) this.submit(orig, dest);
  }

  private queue(orig: Key, dest: Key, meta?: SetPremoveMetadata) {
    const g = this.ground;
    if (!g || this.choosing || !this.waiting) return;
    const add = (from: Key, to: Key, promotion?: Role) => {
      this.choosing = false;
      g.state.premovable.current = undefined;
      this.plan.add(this.ctrl.current.fen, this.ctrl.side, { orig: from, dest: to, promotion });
      this.sync();
    };
    this.choosing = true;
    if (
      !this.promotion.start(
        orig,
        dest,
        { submit: this.submit, premove: this.stacked ? add : undefined },
        { ...meta, premove: false },
      )
    ) {
      this.choosing = false;
      if (this.stacked) add(orig, dest);
    } else if (!this.stacked) this.choosing = false;
  }

  private get waiting() {
    const c = this.ctrl;
    return (
      this.pref.enablePremove && c.mode === 'drill' && c.busy && c.current.fen.split(' ')[1] !== c.side[0]
    );
  }

  // Never feed a projected board to Maia, the move counter or review. Consume only
  // one queued move, checked against the actual legal replies after Maia's move.
  reply(pos: Chess) {
    if (this.plan.moves.length) {
      const queued = this.plan.take(this.ctrl.current.fen, this.ctrl.side, chessgroundDests(pos));
      if (queued) {
        this.promotion.dismiss();
        this.choosing = false;
        this.ctrl.play(uci(queued));
        return;
      }
      this.clear();
    }
    this.ctrl.update();
    const g = this.ground;
    if (g?.state.premovable.current) {
      this.choosing = false;
      if (!g.playPremove()) this.clear();
    }
  }

  sync() {
    const g = this.ground;
    if (!g) return;
    const c = this.ctrl;
    const pos = position(c.current.fen);
    const waiting = this.waiting;
    const project = waiting && this.plan.moves.length > 0;
    const epoch = this.plan.generation;
    const step = c.current;
    const valid = () => epoch === this.plan.generation && step === c.current;
    g.set({
      fen: project ? this.plan.project(step.fen, c.side) : step.fen,
      orientation: c.orientation,
      turnColor: pos.turn,
      check: !project && pos.isCheck(),
      lastMove: !project && step.uci ? uciToMove(step.uci) : undefined,
      highlight: {
        custom: new Map(
          project
            ? [...this.plan.destinations].map(([key, dest]) => [
                key,
                dest ? 'nosweat-premove-dest' : 'nosweat-premove-origin',
              ])
            : [],
        ),
      },
      movable: {
        color: waiting ? c.side : c.canPlay ? pos.turn : undefined,
        dests: c.canPlay ? chessgroundDests(pos) : new Map(),
        events: {
          after: (from, to, meta) => {
            if (valid()) this.after(from, to, meta);
          },
        },
      },
      premovable: {
        enabled: waiting,
        events: {
          set: (from, to, meta) => {
            if (valid()) this.queue(from, to, meta);
          },
          unset: () => {
            if (valid() && !this.stacked) this.promotion.cancelPrePromotion();
          },
        },
      },
    });
    const handle = g.state.dom.elements.container.querySelector('cg-resize');
    handle?.classList.toggle(
      'none',
      this.pref.resizeHandle === ShowResizeHandle.OnlyAtStart && c.mode === 'drill' && c.count > 1,
    );
    const arrow = c.review?.best ?? c.hint;
    const end = c.review && c.review.ply === c.review.last && c.endReason && c.endReason !== 'target';
    const mate = c.endReason === 'checkmate';
    g.setAutoShapes(
      end
        ? endgameShapes(
            step.fen,
            mate ? opposite(pos.turn) : undefined,
            mate ? 'mate' : c.endReason === 'stalemate' ? 'stalemate' : 'draw',
          )
        : arrow
          ? [{ orig: arrow.slice(0, 2) as Key, dest: arrow.slice(2, 4) as Key, brush: 'green' }]
          : [],
    );
  }
}
