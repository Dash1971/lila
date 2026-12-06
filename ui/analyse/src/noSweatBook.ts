import { licon } from 'lib/licon';
import { bookHelp, bookLabel } from 'lib/nosweat/book';
import type { TreeNodeBase } from 'lib/tree/types';
import { hl, type VNode } from 'lib/view';

import { lastOpeningIndex, openingTable } from './noSweatOpening';

// Rebuild only when the reviewed line or opening table changes. Membership uses
// node identity, so a sideline at the same ply cannot inherit the mainline label.
export class BookMoves {
  private line: readonly TreeNodeBase[] = [];
  private table?: ReadonlyMap<string, string>;
  private books = new Set<TreeNodeBase>();

  has(node: TreeNodeBase, line: readonly TreeNodeBase[], reviewed: boolean): boolean {
    const table = openingTable();
    if (!reviewed || !table) return false;
    if (table !== this.table || line.length !== this.line.length || line.some((n, i) => n !== this.line[i])) {
      this.line = line.slice();
      this.table = table;
      const last = lastOpeningIndex(
        line.map(n => n.fen),
        table,
      );
      this.books = new Set(line.slice(1, last + 1).filter(n => n.uci));
    }
    return this.books.has(node);
  }
}

export function bookMovesForColor<T extends TreeNodeBase>(
  line: readonly T[],
  color: Color,
  isBook: (node: T) => boolean,
): T[] {
  return line.filter(n => n.uci && (n.ply % 2 === 1 ? 'white' : 'black') === color && isBook(n));
}

export function nextBookMove<T extends TreeNodeBase>(
  line: readonly T[],
  color: Color,
  fromPly: Ply,
  isBook: (node: T) => boolean,
): T | undefined {
  const moves = bookMovesForColor(line, color, isBook);
  return moves.find(n => n.ply > fromPly) ?? moves[0];
}

export function bookDetails(node: TreeNodeBase): VNode {
  return hl('div.nosweat-book-details', { attrs: { role: 'status', title: bookHelp() } }, [
    hl('span', { attrs: { 'data-icon': licon.Book, 'aria-hidden': 'true' } }),
    hl('strong', node.san ?? ''),
    hl('span', bookLabel()),
  ]);
}
