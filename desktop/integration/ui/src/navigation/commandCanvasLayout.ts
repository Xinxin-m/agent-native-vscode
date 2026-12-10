/** A measured card and its ordered children in the Command Center canvas. */
export type CanvasLayoutNode = {
  id: string;
  width: number;
  height: number;
  children?: readonly CanvasLayoutNode[];
};

export type CanvasLayoutOptions = {
  rootX?: number;
  top?: number;
  columnGap?: number;
  siblingGap?: number;
  rootGap?: number;
};

export type CanvasLayoutPosition = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
};

export type CanvasLayoutEdge = {
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type CanvasLayout = {
  width: number;
  height: number;
  nodes: CanvasLayoutPosition[];
  edges: CanvasLayoutEdge[];
  nodeById: Map<string, CanvasLayoutPosition>;
};

type SizedNode = {
  source: CanvasLayoutNode;
  width: number;
  height: number;
  depth: number;
  children: SizedNode[];
  extent: number;
  cardOffset: number;
  subtreeOffset: number;
};

const measuredSize = (value: number) => Number.isFinite(value) && value > 0 ? value : 1;
const spacing = (value: number | undefined, fallback: number) =>
  Number.isFinite(value) && value! >= 0 ? value! : fallback;

/**
 * Positions a measured forest in left-to-right project, thread, task columns.
 * Every subtree receives enough vertical space for its tallest descendant path.
 */
export function layoutCommandCanvas(
 forest: readonly CanvasLayoutNode[],
 options: CanvasLayoutOptions = {},
): CanvasLayout {
  const rootX = Number.isFinite(options.rootX) ? options.rootX! : 28;
  const top = Number.isFinite(options.top) ? options.top! : 24;
  const columnGap = spacing(options.columnGap, 56);
  const siblingGap = spacing(options.siblingGap, 16);
  const rootGap = spacing(options.rootGap, 32);
  const maximumWidths: number[] = [];

  const prepare = (node: CanvasLayoutNode, depth: number, ancestors: Set<CanvasLayoutNode>): SizedNode => {
    const width = measuredSize(node.width);
    const height = measuredSize(node.height);
    maximumWidths[depth] = Math.max(maximumWidths[depth] || 0, width);

    if (ancestors.has(node)) {
      return {source: node, width, height, depth, children: [], extent: height,
        cardOffset: 0, subtreeOffset: 0};
    }

    const path = new Set(ancestors).add(node);
    const children = (node.children || []).map(child => prepare(child, depth + 1, path));
    const childrenHeight = children.reduce((sum, child) => sum + child.extent, 0)
      + Math.max(0, children.length - 1) * siblingGap;
    const extent = Math.max(height, childrenHeight);
    let childY = (extent - childrenHeight) / 2;
    for (const child of children) {
      child.subtreeOffset = childY;
      childY += child.extent + siblingGap;
    }
    const first = children[0];
    const last = children.at(-1);
    const firstCenter = first ? first.subtreeOffset + first.cardOffset + first.height / 2 : extent / 2;
    const lastCenter = last ? last.subtreeOffset + last.cardOffset + last.height / 2 : extent / 2;
    const requestedOffset = (firstCenter + lastCenter) / 2 - height / 2;
    const cardOffset = Math.max(0, Math.min(extent - height, requestedOffset));
    return {source: node, width, height, depth, children, extent, cardOffset, subtreeOffset: 0};
  };

  const roots = forest.map(root => prepare(root, 0, new Set()));
  const columnX = [rootX];
  for (let depth = 1; depth < maximumWidths.length; depth++) {
    columnX[depth] = columnX[depth - 1] + maximumWidths[depth - 1] + columnGap;
  }

  const nodes: CanvasLayoutPosition[] = [];
  const edges: CanvasLayoutEdge[] = [];
  const nodeById = new Map<string, CanvasLayoutPosition>();

  const emit = (node: SizedNode, parentY: number) => {
    const position: CanvasLayoutPosition = {
      id: node.source.id,
      x: columnX[node.depth],
      y: parentY + node.cardOffset,
      width: node.width,
      height: node.height,
      depth: node.depth,
    };
    nodes.push(position);
    nodeById.set(position.id, position);

    for (const child of node.children) {
      const childTop = parentY + child.subtreeOffset;
      edges.push({
        from: position.id,
        to: child.source.id,
        x1: position.x + position.width,
        y1: position.y + position.height / 2,
        x2: columnX[child.depth],
        y2: childTop + child.cardOffset + child.height / 2,
      });
      emit(child, childTop);
    }
  };

  let rootY = top;
  for (const root of roots) {
    emit(root, rootY);
    rootY += root.extent + rootGap;
  }

  return {
    width: nodes.length ? Math.max(...nodes.map(node => node.x + node.width)) + 28 : 1,
    height: nodes.length ? Math.max(...nodes.map(node => node.y + node.height)) + 24 : 1,
    nodes,
    edges,
    nodeById,
  };
}
