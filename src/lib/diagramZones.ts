// Splits a schema into zones of closely related tables, so the diagram can lay them out side by side
// (a square-ish grid) instead of in one long column. Tables are numbered by their position.

/** A table referenced by more than this share of the tables is a hub (users, tenants…): its own zone */
const HUB_SHARE = 0.15;
/** …and by at least this many, so small schemas have no hubs */
const HUB_MIN_REFERENCES = 8;
/** Smaller groups join the zone they have most keys with */
const MIN_ZONE_SIZE = 3;
/** Bigger groups are split: a zone that tall would stretch its whole row of the grid */
const MAX_ZONE_SIZE = 10;
/** Louvain gives up merging groups after this many levels… */
const MAX_LEVELS = 20;
/** …and moving tables between groups after this many passes over them */
const MAX_PASSES = 20;

/** A foreign key between two tables, by position: `from` references `to` */
export type Pair = [from: number, to: number];

/** The zones of `count` tables linked by `pairs`: lists of table positions, hubs last */
export function zonesOf(count: number, pairs: Pair[]): number[][] {
  const references = new Array<number>(count).fill(0);
  for (const [from, to] of pairs) if (from !== to) references[to]++;
  const limit = Math.max(HUB_MIN_REFERENCES, count * HUB_SHARE);
  const hub = references.map((total) => total > limit);
  const inner = pairs.filter(([from, to]) => from !== to && !hub[from] && !hub[to]);

  const group = communities(count, inner);
  const groups = new Map<number, number[]>();
  for (let table = 0; table < count; table++) {
    if (!hub[table]) groups.set(group[table], [...(groups.get(group[table]) ?? []), table]);
  }

  // Small groups join their most linked neighbour; the ones with none are loose
  const loose: number[] = [];
  for (const [id] of [...groups].sort((a, b) => a[1].length - b[1].length)) {
    // With the tables of the groups that joined it since
    const tables = groups.get(id) ?? [];
    if (tables.length >= MIN_ZONE_SIZE) continue;
    const links = new Map<number, number>();
    for (const [from, to] of inner) {
      const other = group[from] === id ? group[to] : group[to] === id ? group[from] : id;
      if (other !== id && groups.has(other)) links.set(other, (links.get(other) ?? 0) + 1);
    }
    const [target] = [...links].sort((a, b) => b[1] - a[1])[0] ?? [];
    groups.delete(id);
    if (target === undefined) loose.push(...tables);
    else {
      for (const table of tables) group[table] = target;
      groups.get(target)?.push(...tables);
    }
  }

  const hubs = hub.flatMap((isHub, table) => (isHub ? [table] : []));
  return [...groups.values(), loose, hubs].flatMap((tables) => split(tables, inner));
}

/** `tables` in zones of at most MAX_ZONE_SIZE, of even sizes, linked tables next to each other */
function split(tables: number[], pairs: Pair[]): number[][] {
  if (tables.length <= MAX_ZONE_SIZE) return tables.length ? [tables] : [];
  const inside = new Set(tables);
  const neighbours = new Map<number, number[]>(tables.map((table) => [table, []]));
  for (const [from, to] of pairs) {
    if (inside.has(from) && inside.has(to)) {
      neighbours.get(from)?.push(to);
      neighbours.get(to)?.push(from);
    }
  }
  // Breadth first from each table not yet reached, so each chunk follows the keys
  const order: number[] = [];
  const reached = new Set<number>();
  for (const start of tables) {
    for (const queue = [start]; queue.length; ) {
      const table = queue.shift() ?? start;
      if (reached.has(table)) continue;
      reached.add(table);
      order.push(table);
      queue.push(...(neighbours.get(table) ?? []));
    }
  }
  const size = Math.ceil(tables.length / Math.ceil(tables.length / MAX_ZONE_SIZE));
  const zones: number[][] = [];
  for (let start = 0; start < order.length; start += size) zones.push(order.slice(start, start + size));
  return zones;
}

/**
 * Groups of densely linked tables (Louvain: move each table to the group that raises the
 * modularity most, merge the groups into single nodes and repeat while it improves)
 */
function communities(count: number, pairs: Pair[]): number[] {
  // Undirected weights between the current nodes, as "a,b" with a ≤ b
  let weights = new Map<string, number>();
  const add = (map: Map<string, number>, a: number, b: number, weight: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    map.set(key, (map.get(key) ?? 0) + weight);
  };
  for (const [from, to] of pairs) add(weights, from, to, 1);
  let nodes = count;
  let groupOf = Array.from({ length: count }, (_, table) => table);

  for (let level = 0; level < MAX_LEVELS; level++) {
    const neighbours = Array.from({ length: nodes }, () => new Map<number, number>());
    const degree = new Array<number>(nodes).fill(0);
    for (const [key, weight] of weights) {
      const [a, b] = key.split(",").map(Number);
      degree[a] += weight;
      degree[b] += weight;
      if (a !== b) {
        neighbours[a].set(b, weight);
        neighbours[b].set(a, weight);
      }
    }
    const total = degree.reduce((sum, d) => sum + d, 0) || 1;
    const community = Array.from({ length: nodes }, (_, node) => node);
    const communityDegree = [...degree];

    let improved = false;
    for (let moved = true, pass = 0; moved && pass < MAX_PASSES; pass++) {
      moved = false;
      for (let node = 0; node < nodes; node++) {
        const links = new Map<number, number>();
        for (const [other, weight] of neighbours[node]) {
          links.set(community[other], (links.get(community[other]) ?? 0) + weight);
        }
        const own = community[node];
        communityDegree[own] -= degree[node];
        const gain = (target: number) => (links.get(target) ?? 0) - (communityDegree[target] * degree[node]) / total;
        let best = own;
        for (const target of links.keys()) if (gain(target) > gain(best)) best = target;
        communityDegree[best] += degree[node];
        if (best !== own) {
          community[node] = best;
          moved = improved = true;
        }
      }
    }
    if (!improved) break;

    // Each community becomes a node of the next round
    const renumbered = new Map<number, number>();
    for (const id of community) if (!renumbered.has(id)) renumbered.set(id, renumbered.size);
    const merged = new Map<string, number>();
    for (const [key, weight] of weights) {
      const [a, b] = key.split(",").map(Number);
      add(merged, renumbered.get(community[a]) ?? 0, renumbered.get(community[b]) ?? 0, weight);
    }
    groupOf = groupOf.map((node) => renumbered.get(community[node]) ?? 0);
    weights = merged;
    nodes = renumbered.size;
  }
  return groupOf;
}
