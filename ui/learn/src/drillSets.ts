import { Chess } from 'chessops/chess';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { parsePgn } from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';

import { advance, drillOutcome, notation, type Line } from './openingBook';

export type Endgames = Record<string, Record<string, Record<string, string[]> | string[]>>;
export interface Filter {
  category: string;
  motif: string;
  traits: string[];
}
export type Source =
  | { kind: 'opening'; id: string }
  | { kind: 'custom'; name: string; text: string }
  | { kind: 'endgame'; filter: Filter };
export interface Preset {
  source: Source;
  rating: number;
  side: Color;
  length: number | null;
  replay: boolean;
}
export interface Round {
  preset: Preset;
  fen?: string;
}

// An analysis link carries just the selected position, never a PGN or game identifier.
export function drillEntry({ search, hash }: Pick<Location, 'search' | 'hash'>) {
  const fen = new URLSearchParams(hash.slice(1)).get('fen');
  if (fen !== null) return { tab: 'Custom', fen } as const;
  return new URLSearchParams(search).get('endgames') === '1'
    ? ({ tab: 'Endgames' } as const)
    : ({ tab: 'Openings' } as const);
}

export function lineFromText(name: string, input: string): Line {
  const raw = input.trim();
  if (!raw || raw.length > 32000) throw new Error('Invalid input');
  const [first, ...rest] = raw.split(/\r?\n/);
  const hasFen = first.trim().split(/\s/)[0].split('/').length === 8;
  const text = hasFen ? rest.join('\n').trim() : raw;
  const games = parsePgn(text);
  const game = games[0];
  const header = game?.headers.get('FEN');
  if (games.length > 1 || (hasFen && header)) throw new Error('Expected one position');
  const pos = Chess.fromSetup(parseFen(hasFen ? first.trim() : (header ?? INITIAL_FEN)).unwrap()).unwrap();
  const start = makeFen(pos.toSetup());
  const steps = [{ fen: start, san: '', uci: '' }];
  // chessops skips unrecognized tokens. Reject unparsed input instead of drilling a truncated line.
  let moves = text.replace(/^\s*\[\w+\s+"(?:[^"\\]|\\.)*"\s*\]/gm, '').replace(/\{[^}]*\}|;[^\n]*/g, '');
  while (/\([^()]*\)/.test(moves)) moves = moves.replace(/\([^()]*\)/g, ' ');
  const tokens = moves
    .replace(/\d+\.+|\$\d+|[!?]/g, ' ')
    .replace(/(?:1-0|0-1|1\/2-1\/2|½-½|\*)\s*$/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const main = game ? Array.from(game.moves.mainline()) : [];
  if ((!hasFen && !header && !main.length) || tokens.length !== main.length) throw new Error('Invalid PGN');
  for (const [i, { san }] of main.entries()) {
    const m = parseSan(pos, san);
    if (
      !m ||
      tokens[i].replaceAll('0', 'O') !== san.replaceAll('0', 'O') ||
      drillOutcome(pos, steps, 0, null)
    )
      throw new Error('Illegal PGN');
    steps.push(advance(pos, makeUci(m)));
  }
  if (drillOutcome(pos, steps, 0, null)) throw new Error('Game has ended');
  const movesText = notation(steps);
  return { id: start + '\n' + movesText, name, steps, moves: movesText, eco: '', search: '', priority: 0 };
}

export function buckets(data: Endgames, { category, motif }: Filter) {
  const result = new Map<string, string[]>();
  for (const [key, group] of Object.entries(data[category] ?? {})) {
    if (motif && key !== motif) continue;
    for (const [trait, positions] of Object.entries(
      Array.isArray(group) ? { multi_pawns_each: group } : group,
    )) {
      const list = result.get(trait) ?? [];
      list.push(...positions);
      result.set(trait, list);
    }
  }
  return result;
}

export function pool(data: Endgames, filter: Filter) {
  const unique = new Set<string>();
  for (const [key, positions] of buckets(data, filter)) {
    if (!filter.traits.includes(key)) continue;
    for (const fen of positions) unique.add(fen.split(' ').length === 4 ? fen + ' 0 1' : fen);
  }
  return [...unique];
}

export function same(a: Preset, b: Preset) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// A queue cycle contains each selected position once, even for overlapping endgame filters.
export function cycle(presets: Preset[], data: Endgames, previous?: Round, random = Math.random) {
  const rounds: Round[] = [];
  const seen = new Set<string>();
  for (const preset of presets) {
    if (preset.source.kind === 'endgame') {
      for (const fen of pool(data, preset.source.filter)) {
        const id = preset.rating + ' ' + fen;
        if (!seen.has(id)) rounds.push({ preset, fen });
        seen.add(id);
      }
    } else rounds.push({ preset });
  }
  for (let i = rounds.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rounds[i], rounds[j]] = [rounds[j], rounds[i]];
  }
  if (
    previous &&
    rounds.length > 1 &&
    rounds[0].fen === previous.fen &&
    same(rounds[0].preset, previous.preset)
  )
    [rounds[0], rounds[1]] = [rounds[1], rounds[0]];
  return rounds;
}
