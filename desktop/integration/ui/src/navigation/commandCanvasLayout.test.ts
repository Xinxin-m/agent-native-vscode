import {describe, expect, it} from 'vitest';
import {layoutCommandCanvas, type CanvasLayoutNode} from './commandCanvasLayout';

const node = (id: string, width: number, height: number, children: CanvasLayoutNode[] = []): CanvasLayoutNode =>
 ({id, width, height, children});

describe('Command Center canvas layout', () => {
 it('keeps project, thread, and task cards in ordered columns with card-boundary edges', () => {
  const layout = layoutCommandCanvas([
   node('project-a', 180, 64, [node('thread-a1', 240, 72, [node('task-a1', 250, 48)]), node('thread-a2', 220, 88)]),
   node('project-b', 200, 60, [node('thread-b1', 240, 72)]),
  ]);

  expect(layout.nodes.map(row => [row.id, row.depth])).toEqual([
   ['project-a', 0], ['thread-a1', 1], ['task-a1', 2], ['thread-a2', 1], ['project-b', 0], ['thread-b1', 1],
  ]);
  expect(layout.nodeById.get('project-a')!.x).toBe(28);
  expect(layout.nodeById.get('thread-a1')!.x).toBe(284);
  expect(layout.nodeById.get('task-a1')!.x).toBe(580);
  expect(layout.edges[0]).toEqual({from: 'project-a', to: 'thread-a1', x1: 208, y1: 108, x2: 284, y2: 60});
  expect(layout.edges.at(-1)?.from).toBe('project-b');
  expect(layout.width).toBe(858);
 });

 it('centers a tall parent in its column while the child group is centered beneath it', () => {
  const layout = layoutCommandCanvas([
   node('tall-project', 180, 200, [node('short-thread-a', 230, 30), node('short-thread-b', 230, 30)]),
  ]);
  const parent = layout.nodeById.get('tall-project')!;
  const children = [layout.nodeById.get('short-thread-a')!, layout.nodeById.get('short-thread-b')!];

  expect(children[0].y).toBe(86);
  expect(children[1].y).toBe(132);
  expect(parent.y + parent.height / 2).toBe((children[0].y + children[0].height / 2
   + children[1].y + children[1].height / 2) / 2);
 });

 it('allocates separate vertical space for the complete tallest subtree', () => {
  const layout = layoutCommandCanvas([
   node('parent', 180, 64, [
    node('thread-one', 230, 50, [node('one-a', 250, 84), node('one-b', 250, 110)]),
    node('thread-two', 230, 80, [node('two', 250, 56)]),
   ]),
   node('next-project', 180, 64, [node('next-thread', 230, 50)]),
  ]);

  const cardBottom = (id: string) => {
   const card = layout.nodeById.get(id)!;
   return card.y + card.height;
  };
  const cardTop = (id: string) => layout.nodeById.get(id)!.y;

  expect(cardTop('thread-two')).toBeGreaterThanOrEqual(cardBottom('thread-one') + 16);
  expect(cardTop('next-project')).toBeGreaterThanOrEqual(cardBottom('parent') + 32);
  expect(cardTop('next-thread')).toBeGreaterThanOrEqual(cardBottom('two') + 32);
  expect(layout.nodeById.get('parent')!.y + 32).toBeCloseTo(
   (layout.nodeById.get('thread-one')!.y + layout.nodeById.get('thread-one')!.height / 2
    + layout.nodeById.get('thread-two')!.y + layout.nodeById.get('thread-two')!.height / 2) / 2,
  );
 });

 it('returns a minimal empty canvas and keeps dimensions positive for unmeasured cards', () => {
  expect(layoutCommandCanvas([])).toMatchObject({width: 1, height: 1, nodes: [], edges: []});
  const layout = layoutCommandCanvas([node('zero', 0, Number.NaN)]);
  expect(layout.nodeById.get('zero')).toMatchObject({width: 1, height: 1, x: 28, y: 24});
 });
});
