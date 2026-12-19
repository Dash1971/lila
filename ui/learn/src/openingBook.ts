import { Chess } from 'chessops/chess';
import { INITIAL_FEN, makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { normalizeMove } from 'chessops/variant';

import { standardUci, type Candidate } from 'lib/nosweat/core';

export interface Step {
  fen: string;
  uci: string;
  san: string;
}
export const initial: Step = { fen: INITIAL_FEN, uci: '', san: '' };
export const epd = (fen: string) => fen.split(' ', 4).join(' ');

export function advance(pos: Chess, uci: string): Step {
  const move = parseUci(uci);
  if (!move || !pos.isLegal(move)) throw new Error('Illegal opening move');
  const normalized = normalizeMove(pos, move);
  const san = makeSan(pos, normalized);
  const canonical = standardUci(pos, normalized);
  pos.play(normalized);
  return { fen: makeFen(pos.toSetup()), san, uci: canonical };
}

export function moveNumber(before: Step, showBlack: boolean) {
  const fields = before.fen.split(' ');
  return fields[1] === 'w' ? fields[5] + '. ' : showBlack ? fields[5] + '... ' : '';
}
export const notation = (steps: Step[]) =>
  steps
    .slice(1)
    .map(({ san }, i) => moveNumber(steps[i], i === 0) + san)
    .join(' ');

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replaceAll('defence', 'defense');

const suggested = [
  'Sicilian Defense',
  "Queen's Gambit",
  'Italian Game',
  'Caro-Kann Defense',
  'Ruy Lopez',
  'French Defense',
  'London System',
  "King's Indian Defense",
  'English Opening',
  'Scandinavian Defense',
  'Sicilian Defense: Najdorf Variation',
  'Sicilian Defense: Dragon Variation',
  'Sicilian Defense: Alapin Variation',
  'Sicilian Defense: Closed',
  'Sicilian Defense: Accelerated Dragon',
  'Sicilian Defense: Taimanov Variation',
];

export type Entry = [string, string, string];
export interface Line {
  id: string;
  name: string;
  eco: string;
  steps: Step[];
  moves: string;
  search: string;
  priority: number;
}

// CC0 lichess-org/chess-openings UCI sequences in the same order as Mute's
// openings.json. Verify the join and index intermediate positions, not prefixes.
export class OpeningBook {
  readonly positions = new Map<string, Line[]>();
  readonly named = new Map<string, Line>();
  readonly lines: Line[] = [];

  constructor(entries: Entry[], sequences: string[]) {
    if (entries.length !== sequences.length) throw new Error('Incomplete opening catalog');
    const edges = new Map<string, { step: Step; pos: Chess }>();
    const first = new Set<string>();
    for (const [i, [id, eco, name]] of entries.entries()) {
      let pos = Chess.default();
      const steps = [initial];
      for (const uci of sequences[i].split(' ')) {
        const key = steps[steps.length - 1].fen + ' ' + uci;
        let child = edges.get(key);
        if (!child) {
          const next = pos.clone();
          child = { step: advance(next, uci), pos: next };
          edges.set(key, child);
        }
        pos = child.pos;
        steps.push(child.step);
      }
      if (epd(steps[steps.length - 1].fen) !== id) throw new Error('Opening position mismatch');
      const moves = notation(steps);
      const rank = suggested.indexOf(name);
      const priority = rank === -1 || first.has(name) ? 100 + steps.length : rank;
      first.add(name);
      const line = {
        id,
        eco,
        name,
        steps,
        moves,
        search: normalize(name + ' ' + eco + ' ' + moves),
        priority,
      };
      this.named.set(id, line);
      this.lines.push(line);
      for (const key of new Set(steps.slice(1).map(step => epd(step.fen)))) {
        const group = this.positions.get(key);
        if (group) group.push(line);
        else this.positions.set(key, [line]);
      }
    }
    this.positions.set(epd(INITIAL_FEN), this.lines);
  }

  find(fen: string, query: string, order: string, saved?: Set<string>): Line[] {
    const id = epd(fen);
    const terms = normalize(query).split(' ');
    const matches = (this.positions.get(id) ?? []).filter(
      line => (!saved || saved.has(line.id)) && terms.every(term => line.search.includes(term)),
    );
    return matches.sort((a, b) => {
      if (order === 'az') return a.name.localeCompare(b.name);
      const diff =
        order === 'eco'
          ? a.eco.localeCompare(b.eco)
          : order === 'short'
            ? a.steps.length - b.steps.length
            : 0;
      return (
        diff ||
        Number(b.id === id) - Number(a.id === id) ||
        a.priority - b.priority ||
        a.steps.length - b.steps.length ||
        a.name.localeCompare(b.name)
      );
    });
  }
}

export function sample(candidates: Candidate[], r = Math.random()): string {
  let total = 0;
  for (const move of candidates) {
    total += move.probability;
    if (r < total) return move.uci;
  }
  return candidates[candidates.length - 1].uci;
}

// Only force the opponent's book moves while rehearsing the chosen line.
export function rehearsal(steps: Step[], line: Line): string | undefined {
  const ply = steps.length;
  if (line.steps[ply] && line.steps[ply - 1].fen === steps[ply - 1].fen) return line.steps[ply].uci;
  return undefined;
}

export const played = (steps: Step[], start: number, side: Color) =>
  steps.slice(start + 1).filter(step => step.fen.split(' ')[1] !== side[0]).length;

// As in Maia's opening drills, board endings take precedence over the optional target.
export function drillOutcome(pos: Chess, steps: Step[], count: number, target: number | null) {
  const { fen } = steps[steps.length - 1];
  if (pos.isCheckmate()) return 'checkmate';
  if (pos.isStalemate()) return 'stalemate';
  if (pos.isInsufficientMaterial()) return 'insufficientMaterial';
  if (steps.filter(s => epd(s.fen) === epd(fen)).length >= 3) return 'threefoldRepetition';
  if (pos.halfmoves >= 100) return 'fiftyMovesWithoutProgress';
  return target !== null && count >= target ? 'target' : undefined;
}
