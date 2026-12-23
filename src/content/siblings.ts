/**
 * Putting siblings in another order, and back.
 *
 * Languages order a sentence differently ("Call <code>useState</code> in <a>Counter</a>" starts
 * with Counter in Japanese), so the page's own elements trade places within their parent. They
 * are moved, never cloned: links, listeners and the page's references to them keep working. The
 * page may add or remove siblings before we put things back, which is why a move remembers the
 * whole stretch it touched rather than single positions.
 */

/** A stretch of siblings that was put in another order. */
export interface Move {
  parent: Node;
  /** The neighbours of the stretch (null at the ends of the parent). */
  prev: Node | null;
  next: Node | null;
  /** The stretch in the page's order, and in the order the translation needed. */
  before: Node[];
  after: Node[];
}

let moved = new WeakSet<Node>();

/** Nodes moved by us since the last call: lets the MutationObserver tell our moves from the page's. */
export function takeOwnMoves(): WeakSet<Node> {
  const own = moved;
  moved = new WeakSet();
  return own;
}

/** Newer than our minimum Chrome version: unlike insertBefore, keeps focus, animations and frames. */
type Parent = Node & { moveBefore?(node: Node, child: Node | null): void };

/** Makes `order` consecutive siblings ending right before `next`, moving only what is out of place. */
function arrange(parent: Parent, order: readonly Node[], next: Node | null): void {
  let ref = next;
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i]!;
    if (n.nextSibling !== ref) {
      moved.add(n);
      if (parent.moveBefore) parent.moveBefore(n, ref);
      else parent.insertBefore(n, ref);
    }
    ref = n;
  }
}

/**
 * True when `b` is a later sibling of `a` and the two can trade places without getting in the
 * page's way. Frameworks mark where a list or a conditional part begins and ends with comments,
 * empty text nodes or a text node right after another, and may remove whatever is between two
 * marks: an element moved across one would be removed with the wrong part, or left behind.
 */
export function canSwap(a: Node, b: Node): boolean {
  let afterText = false;
  for (let n = a.nextSibling; n !== b; n = n.nextSibling) {
    if (!n || n.nodeType === Node.COMMENT_NODE) return false;
    const isText = n.nodeType === Node.TEXT_NODE;
    if (isText && (afterText || !(n as Text).data)) return false;
    afterText = isText;
  }
  return true;
}

/**
 * Rearranges siblings among the places they occupy; everything between them stays where it is.
 *
 * @param places the siblings in document order
 * @param order the same siblings in the order wanted
 */
export function reorder(places: readonly Node[], order: readonly Node[]): Move | null {
  const wrong = places.filter((n, i) => n !== order[i]);
  const first = wrong[0];
  const last = wrong[wrong.length - 1];
  const parent = first?.parentNode;
  if (!first || !last || !parent) return null;
  const before: Node[] = [];
  for (let n: Node | null = first; n; n = n === last ? null : n.nextSibling) before.push(n);
  const taker = new Map(places.map((n, i) => [n, order[i]!]));
  const move: Move = {
    parent,
    prev: first.previousSibling,
    next: last.nextSibling,
    before,
    after: before.map((n) => taker.get(n) ?? n),
  };
  arrange(parent, move.after, move.next);
  return move;
}

/**
 * Undoes a move, whatever the page added or removed in the meantime.
 *
 * @param byPage nodes the page has inserted or moved since: they stay next to the node the page
 *               put them before. If the rest is not in the order we left it in either, nothing is
 *               moved, as the page then has an order of its own.
 */
export function restoreOrder({ parent, prev, next, before, after }: Move, byPage: ReadonlySet<Node> = new Set()): void {
  const here = (n: Node) => n.parentNode === parent;
  const stayed = (n: Node | null): n is Node => !!n && here(n) && !byPage.has(n);
  const left = after.filter(stayed);
  if (!left.length) return;

  // What the stretch looks like now. Without a neighbour to go by, it begins or ends with our nodes.
  const start = stayed(prev) ? prev.nextSibling : prev ? left[0]! : parent.firstChild;
  const end = stayed(next) ? next : next ? left[left.length - 1]!.nextSibling : null;
  const now: Node[] = [];
  for (let n = start; n && n !== end; n = n.nextSibling) now.push(n);
  const known = new Set(left);
  const ours = now.filter((n) => known.has(n));
  if (ours.length !== left.length || ours.some((n, i) => n !== left[i])) return;

  // The page's nodes go along with one of ours: with the node they replaced if they sit in the
  // place of one that is gone, else with the one they were inserted before.
  const added = new Map<Node, Node[]>();
  let waiting: Node[] = [];
  let at = 0;
  const attach = (to: number) => {
    const target = after.slice(at, to).find((n) => !here(n)) ?? after[to];
    if (!waiting.length || !target) return;
    added.set(target, waiting);
    waiting = [];
  };
  for (const n of now) {
    if (known.has(n)) {
      const i = after.indexOf(n, at);
      attach(i);
      at = i + 1;
    } else {
      waiting.push(n);
    }
  }
  attach(after.length);
  const order = before.flatMap((n) => [...(added.get(n) ?? []), ...(known.has(n) ? [n] : [])]);
  arrange(parent, order, waiting[0] ?? end);
}
