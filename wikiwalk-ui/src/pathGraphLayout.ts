import { Page } from "./service";

// Every shortest path has the same length, so a page's index within a path is
// its distance from the source. That makes the result a layered graph: one
// column per step, with edges only between neighbouring columns.

export type GraphNode = {
  key: string;
  depth: number;
  /** Number of paths passing through this node */
  pathCount: number;
  /** Absent for the node standing in for the pages that did not fit */
  page?: Page;
  /** How many pages this node stands for */
  size: number;
};

export type GraphEdge = {
  key: string;
  source: string;
  target: string;
  pathCount: number;
};

export type PathGraph = {
  layers: GraphNode[][];
  edges: GraphEdge[];
  /** Each path as the node keys it passes through */
  routes: string[][];
};

const ORDERING_SWEEPS = 12;

const overflowKey = (depth: number) => `${depth}:more`;

/**
 * Builds the graph, showing at most `maxRows` nodes per column. When a column
 * is too long, the pages on the most paths are kept and the rest are merged
 * into a single node.
 */
export function buildPathGraph(paths: Page[][], maxRows: number): PathGraph {
  const depthCount = Math.max(0, ...paths.map((path) => path.length));
  const columns = Array.from(
    { length: depthCount },
    () => new Map<number, GraphNode>()
  );
  for (const path of paths) {
    path.forEach((page, depth) => {
      const node = columns[depth].get(page.id);
      if (node) {
        node.pathCount++;
      } else {
        columns[depth].set(page.id, {
          key: `${depth}:${page.id}`,
          depth,
          pathCount: 1,
          page,
          size: 1,
        });
      }
    });
  }

  const hidden = new Set<string>();
  const layers = columns.map((column, depth) => {
    const nodes = [...column.values()];
    if (nodes.length <= maxRows) return nodes;
    nodes.sort((a, b) => b.pathCount - a.pathCount);
    const rest = nodes.splice(Math.max(1, maxRows - 1));
    rest.forEach((node) => hidden.add(node.key));
    nodes.push({
      key: overflowKey(depth),
      depth,
      pathCount: rest.reduce((sum, node) => sum + node.pathCount, 0),
      size: rest.length,
    });
    return nodes;
  });

  const routes = paths.map((path) =>
    path.map((page, depth) => {
      const key = `${depth}:${page.id}`;
      return hidden.has(key) ? overflowKey(depth) : key;
    })
  );

  const edges = new Map<string, GraphEdge>();
  for (const route of routes) {
    for (let i = 1; i < route.length; i++) {
      const key = edgeKey(route[i - 1], route[i]);
      const edge = edges.get(key);
      if (edge) {
        edge.pathCount++;
      } else {
        edges.set(key, {
          key,
          source: route[i - 1],
          target: route[i],
          pathCount: 1,
        });
      }
    }
  }

  const graph = { layers, edges: [...edges.values()], routes };
  orderLayers(graph);
  return graph;
}

export const edgeKey = (source: string, target: string) =>
  `${source}>${target}`;

/**
 * Reduces edge crossings by repeatedly sorting each column by the average
 * position of its neighbours, alternating direction (the barycentre method).
 */
function orderLayers({ layers, edges }: PathGraph) {
  const before = new Map<string, GraphEdge[]>();
  const after = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    before.set(edge.target, [...(before.get(edge.target) ?? []), edge]);
    after.set(edge.source, [...(after.get(edge.source) ?? []), edge]);
  }

  const position = new Map<string, number>();
  const place = (layer: GraphNode[]) =>
    layer.forEach((node, i) => position.set(node.key, (i + 0.5) / layer.length));
  layers.forEach(place);

  const average = (keys: string[]) =>
    keys.reduce((sum, key) => sum + position.get(key)!, 0) / keys.length;

  const sortLayer = (layer: GraphNode[], forward: boolean) => {
    const score = new Map(
      layer.map((node) => {
        // Merged pages always sit at the bottom of their column
        if (!node.page) return [node.key, Infinity];
        const neighbours = forward
          ? before.get(node.key)?.map((edge) => edge.source)
          : after.get(node.key)?.map((edge) => edge.target);
        return [
          node.key,
          neighbours ? average(neighbours) : position.get(node.key)!,
        ];
      })
    );
    layer.sort((a, b) => {
      const [x, y] = [score.get(a.key)!, score.get(b.key)!];
      return x === y ? 0 : x - y;
    });
    place(layer);
  };

  for (let sweep = 0; sweep < ORDERING_SWEEPS; sweep++) {
    const forward = sweep % 2 === 0;
    const order = forward ? layers : [...layers].reverse();
    order.slice(1).forEach((layer) => sortLayer(layer, forward));
  }
}
