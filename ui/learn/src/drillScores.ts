import { stockfishWinrate } from 'lib/nosweat/candidateQuality';
import type { Candidate } from 'lib/nosweat/core';
import type { LabScore } from 'lib/nosweat/maiaLabModel';

import type { Step } from './openingBook';

// CSSLab/maia-platform-frontend df1a120d (GPL-3.0): useOpeningDrillController, types/node and constants/analysis.
// Index by the position BEFORE each decision. Repeated positions can have different histories.
export interface Decision {
  ply: number;
  played: Step;
  byRating: Map<number, Candidate[]>;
  scores: Map<string, LabScore>;
}

export function decisions(steps: Step[], start: number, side: Color): Decision[] {
  return steps.flatMap((s, ply) =>
    ply >= start && steps[ply + 1] && s.fen.split(' ')[1] === side[0]
      ? [{ ply, played: steps[ply + 1], byRating: new Map(), scores: new Map() }]
      : [],
  );
}

export function styleMatch(turns: Decision[], ratings: number[]) {
  if (!turns.length || !ratings.length) return undefined;
  const distribution = [];
  for (const rating of ratings) {
    let sum = 0;
    for (const turn of turns) {
      const p = turn.byRating.get(rating)?.find(m => m.uci === turn.played.uci)?.probability;
      if (p === undefined || !Number.isFinite(p) || p < 0 || p > 1) return undefined;
      sum += Math.log(Math.max(p, 0.001));
    }
    // Maia's chart is a scaled mean log likelihood, not a probability of a skill rating.
    distribution.push({ rating, score: 1 + sum / turns.length / 8 });
  }
  return { distribution, best: distribution.reduce((a, b) => (b.score > a.score ? b : a)) };
}

export function assess(turn: Decision, rating: number, white: boolean) {
  const policy = turn.byRating.get(rating);
  if (!policy || !turn.scores.size) return undefined;
  const rates = new Map<string, number>();
  for (const [move, { score, depth }] of turn.scores) {
    const value = stockfishWinrate(score, white);
    if (depth < 12 || value === undefined) return undefined;
    rates.set(move, value);
  }
  const played = rates.get(turn.played.uci);
  const probability = policy.find(m => m.uci === turn.played.uci)?.probability;
  if (played === undefined || probability === undefined || policy.some(m => !rates.has(m.uci)))
    return undefined;
  const loss = Math.max(...rates.values()) - played;
  const advantage = played - policy.reduce((acc, m) => acc + m.probability * rates.get(m.uci)!, 0);
  const quality =
    loss >= 0.1
      ? 'blunder'
      : loss >= 0.05
        ? 'inaccuracy'
        : probability <= 0.1 && advantage >= 0.05
          ? 'excellent'
          : 'good';
  return { turn, quality, impact: quality === 'excellent' ? advantage : loss, probability } as const;
}

export function summary(turns: Decision[], rating: number, white: boolean) {
  const grades = turns.flatMap(turn => assess(turn, rating, white) ?? []);
  const critical = grades
    .filter(g => g.quality !== 'good')
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 5);
  const accuracy =
    grades.length && grades.length === turns.length
      ? grades.filter(g => g.quality === 'good' || g.quality === 'excellent').length / grades.length
      : undefined;
  return { grades, critical, accuracy };
}
