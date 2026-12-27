import type { TopologyEdge } from './topology-graph'

export interface Point {
  x: number
  y: number
}

export interface NodeSize {
  width: number
  height: number
  hub: boolean
}

interface Bounds {
  width: number
  height: number
  isMobile: boolean
}

const TAU = 2 * Math.PI
const PADDING = 10

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(min, value), max)
}

function fit(point: Point, size: NodeSize, bounds: Bounds): Point {
  const marginX = Math.min(bounds.width / 2, size.width / 2 + PADDING)
  const marginY = Math.min(bounds.height / 2, size.height / 2 + PADDING)
  return {
    x: clamp(point.x, marginX, bounds.width - marginX),
    y: clamp(point.y, marginY, bounds.height - marginY),
  }
}

// Distance along a link from the centre of a rectangular card to its border.
function radius(size: Pick<NodeSize, 'width' | 'height'>, direction: Point) {
  if (!size.width || !size.height)
    return 0
  return Math.min(size.width / Math.abs(direction.x), size.height / Math.abs(direction.y)) / 2
}

function direction(angle: number): Point {
  return { x: Math.sin(angle), y: -Math.cos(angle) }
}

function offset(point: Point, vector: Point, distance: number): Point {
  return { x: point.x + vector.x * distance, y: point.y + vector.y * distance }
}

function distance(a: Point, b: Point) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

// A segment must overlap the card on both screen axes and on the axis
// perpendicular to the segment. Allow a small gap around the border.
function coversLink(p: Point, size: NodeSize, a: Point, b: Point) {
  const w = size.width / 2 + 4
  const h = size.height / 2 + 4
  if (p.x + w < Math.min(a.x, b.x) || p.x - w > Math.max(a.x, b.x)
    || p.y + h < Math.min(a.y, b.y) || p.y - h > Math.max(a.y, b.y)) {
    return false
  }
  const dx = b.x - a.x
  const dy = b.y - a.y
  return Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) < Math.abs(dy) * w + Math.abs(dx) * h
}

function layoutHubs(hubs: string[], sizes: Map<string, NodeSize>, bounds: Bounds) {
  const { width, height, isMobile } = bounds
  const hubWidth = Math.max(0, ...hubs.map(id => sizes.get(id)!.width))
  const hubHeight = Math.max(0, ...hubs.map(id => sizes.get(id)!.height))
  const phase = hubs.length === 2 && width > height ? Math.PI / 2 : 0
  const positions = new Map<string, Point>()
  if (!hubs.length)
    return positions
  const axes = hubs.map((_, i) => direction(phase - TAU * i / hubs.length))
  const xs = axes.map(p => p.x)
  const ys = axes.map(p => p.y)
  const midX = (Math.max(...xs) + Math.min(...xs)) / 2
  const midY = (Math.max(...ys) + Math.min(...ys)) / 2
  const gapX = isMobile ? clamp(width * 0.09, 20, 52) : clamp(width * 0.1, 64, 132)
  const gapY = clamp(height * 0.14, 38, 100)
  // Scale the inner ring for wider HUB cards. Centre its bounding box even
  // when the polygon has an odd number of vertices.
  const scale = 2 * Math.sin(Math.PI / Math.max(2, hubs.length))
  const rx = (hubWidth + gapX) / scale
  const ry = (hubHeight + gapY) / Math.max(0.5, scale * 0.87)
  hubs.forEach((id, i) => {
    const axis = axes[i]!
    positions.set(id, fit({
      x: width / 2 + (axis.x - midX) * rx,
      y: height / 2 + (axis.y - midY) * ry,
    }, sizes.get(id)!, bounds))
  })
  return positions
}

// Prefer a live peer for placement. Keep the configured peer for a disconnected
// repeater. Rendering still uses every edge, including concurrent extra links.
export function hubPeers(edges: TopologyEdge[], sizes: Map<string, NodeSize>) {
  const owners = new Map<string, string>()
  const live = new Set<string>()
  const order = new Map([...sizes.keys()].map((id, index) => [id, index]))
  for (const edge of edges) {
    const [hub, peer] = sizes.get(edge.source)?.hub ? [edge.source, edge.target] : [edge.target, edge.source]
    if (!sizes.get(hub)?.hub || sizes.get(peer)?.hub !== false)
      continue
    // Multiple live links are valid. Break ties by configuration order
    // rather than the numeric property order of the status snapshot.
    if (live.has(peer) && !edge.connected)
      continue
    const current = owners.get(peer)
    if (current && live.has(peer) === edge.connected && order.get(current)! <= order.get(hub)!)
      continue
    owners.set(peer, hub)
    if (edge.connected)
      live.add(peer)
  }
  return owners
}

export function solveTopologyLayout(sizes: Map<string, NodeSize>, owners: Map<string, string>, bounds: Bounds) {
  const hubs = [...sizes.keys()].filter(id => sizes.get(id)!.hub)
  const positions = layoutHubs(hubs, sizes, bounds)
  const groups = new Map<string | undefined, string[]>()
  for (const [id, size] of sizes) {
    if (size.hub)
      continue
    const owner = owners.get(id)
    const group = groups.get(owner) ?? []
    group.push(id)
    groups.set(owner, group)
  }

  const { width, height, isMobile } = bounds
  const centre = { x: width / 2, y: height / 2 }
  const gap = isMobile ? clamp(height * 0.11, 38, 85) : clamp(width * 0.085, 62, 108)
  // Give each repeater an outward-facing sector, searching adjacent angles
  // and shorter/longer spokes when the viewport or a neighbour blocks it.
  for (const [hub, ids] of groups) {
    const origin = hub ? positions.get(hub)! : centre
    const parent = hub ? sizes.get(hub)! : { width: 0, height: 0 }
    const fullCircle = !hub || hubs.length === 1
    const axis = fullCircle ? 0 : Math.atan2(origin.x - centre.x, centre.y - origin.y)
    const innerRadius = distance(origin, centre)
    const outward = direction(axis)
    const step = fullCircle ? TAU / ids.length : Math.min(1.28, 2.85 / Math.max(1, ids.length - 1))
    const middle = (ids.length - 1) / 2
    // Place the central spokes first. The outer ones have more freedom to
    // wrap around the sides on narrow screens.
    const slots = ids.map((id, index) => ({ id, index }))
    slots.sort((a, b) => Math.abs(a.index - middle) - Math.abs(b.index - middle))
    for (const { id, index } of slots) {
      const size = sizes.get(id)!
      const target = fullCircle ? step * index : axis + (index - middle) * step
      let best = centre
      let bestScore = Infinity
      for (let i = 0; i <= 36; i++) {
        const deviation = Math.ceil(i / 2) * Math.PI / 18 * (i % 2 ? -1 : 1)
        const penalty = Math.abs(deviation) * 65
        if (penalty >= bestScore)
          break
        const vector = direction(target + deviation)
        const borders = radius(parent, vector) + radius(size, vector)
        for (const factor of [1, 0.7, 1.4, 0.45, 1.9, 2.5]) {
          const ideal = offset(origin, vector, borders + gap * factor)
          const point = fit(ideal, size, bounds)
          let score = penalty + distance(ideal, point) * 1.4 + Math.abs(1 - factor) * gap
          // Avoid folding an outer branch back into the HUB triangle.
          const projection = (point.x - origin.x) * outward.x + (point.y - origin.y) * outward.y
          if (!fullCircle) {
            score += Math.max(0, -projection) * 2
            score += Math.max(0, innerRadius - distance(point, centre)) * 6
          }
          if (score >= bestScore)
            continue
          for (const [peer, position] of positions) {
            const other = sizes.get(peer)!
            const dx = Math.abs(position.x - point.x) - (other.width + size.width) / 2
            const dy = Math.abs(position.y - point.y) - (other.height + size.height) / 2
            const clearance = Math.max(dx, dy)
            score += Math.max(0, 18 - clearance) * 6 + Math.max(0, 6 - clearance) * 100
            if (hub && peer !== hub && coversLink(position, other, origin, point))
              score += 220
            const peerHub = owners.get(peer)
            if (peerHub && coversLink(point, size, positions.get(peerHub)!, position))
              score += 220
            if (score >= bestScore)
              break
          }
          if (score < bestScore) {
            best = point
            bestScore = score
          }
        }
      }
      positions.set(id, best)
    }
  }
  return positions
}

// Determine the destination for an expanded card and its neighbours.
export function expandLinks(
  resting: Map<string, Point>,
  sizes: Map<string, NodeSize>,
  changes: Map<string, NodeSize>,
  owners: Map<string, string>,
  bounds: Bounds,
) {
  if (!changes.size)
    return resting
  const positions = new Map(resting)
  for (const [id, size] of changes) {
    const origin = resting.get(id)
    const base = sizes.get(id)
    if (!origin || !base)
      continue
    const owner = owners.get(id)
    const hub = owner && resting.get(owner)
    const centre = hub || { x: bounds.width / 2, y: bounds.height / 2 }
    const angle = Math.atan2(origin.x - centre.x, centre.y - origin.y)
    const vector = direction(angle)
    const growthX = Math.max(0, (size.width - base.width) / 2)
    const growthY = Math.max(0, (size.height - base.height) / 2)
    // Keep the original hit area inside the growing card at all times.
    let point = fit({
      x: origin.x + clamp(vector.x * 2, -1, 1) * growthX * 0.95,
      y: origin.y + clamp(vector.y * 2, -1, 1) * growthY * 0.95,
    }, size, bounds)
    // If two HUBs no longer fit side by side, share the vertical clearance
    // instead of pushing the entire neighbouring HUB into its repeaters.
    if (size.hub) {
      for (const [peer, position] of resting) {
        const other = sizes.get(peer)!
        if (!other.hub || changes.has(peer) || size.width + other.width + 8 <= bounds.width - 2 * PADDING)
          continue
        const dy = point.y - position.y
        const overlap = (size.height + other.height) / 2 + 8 - Math.abs(dy)
        if (overlap > 0)
          point = fit({ x: point.x, y: point.y + Math.sign(dy || vector.y || 1) * overlap / 2 }, size, bounds)
      }
    }
    positions.set(id, point)

    if (owner && hub) {
      const stretch = Math.min(1, (growthX + growthY) / 90)
      // When the card reaches the viewport edge, let the other end give way.
      const extra = radius(size, vector) - radius(base, vector) + distance(origin, hub) - distance(point, hub)
      const shift = clamp(extra + 15 * stretch, 0, 26 * stretch)
      positions.set(owner, fit(offset(hub, vector, -shift), sizes.get(owner)!, bounds))
    }
  }

  // Clear the closest neighbours first so that a crowded row can push the
  // next row back instead of sending a repeater across the entire screen.
  const placed = new Map(changes)
  const neighbours = []
  for (const [id, point] of positions) {
    if (changes.has(id))
      continue
    const size = sizes.get(id)!
    let clearance = Infinity
    for (const [key, box] of changes) {
      const centre = positions.get(key)!
      const dx = Math.abs(centre.x - point.x) - (box.width + size.width) / 2
      const dy = Math.abs(centre.y - point.y) - (box.height + size.height) / 2
      clearance = Math.min(clearance, Math.max(dx, dy))
    }
    neighbours.push({ id, point, size, clearance })
  }
  neighbours.sort((a, b) => a.clearance - b.clearance)
  for (const { id, point, size } of neighbours) {
    positions.set(id, nearestFreePosition(point, size, positions, placed, bounds))
    placed.set(id, size)
  }
  return positions
}

function nearestFreePosition(
  point: Point,
  size: NodeSize,
  positions: Map<string, Point>,
  placed: Map<string, NodeSize>,
  bounds: Bounds,
): Point {
  const blockers = Array.from(placed, ([peer, other]) => ({
    centre: positions.get(peer)!,
    dx: (size.width + other.width) / 2,
    dy: (size.height + other.height) / 2,
  }))
  const clear = (candidate: Point, gap: number) => blockers.every(({ centre, dx, dy }) =>
    Math.abs(centre.x - candidate.x) >= dx + gap || Math.abs(centre.y - candidate.y) >= dy + gap)

  if (clear(point, 4))
    return point

  // The nearest free position is aligned with the original centre or
  // with an edge of a blocker, including corners between two blockers.
  let best = point
  let bestScore = Infinity
  for (const gap of [8, 4]) {
    const xs = new Set([point.x])
    const ys = new Set([point.y])
    for (const { centre, dx, dy } of blockers) {
      xs.add(centre.x - dx - gap).add(centre.x + dx + gap)
      ys.add(centre.y - dy - gap).add(centre.y + dy + gap)
    }
    for (const x of xs) {
      for (const y of ys) {
        const candidate = fit({ x, y }, size, bounds)
        const score = distance(point, candidate) + (8 - gap) * 4
        if (score < bestScore && clear(candidate, gap - 0.01)) {
          best = candidate
          bestScore = score
        }
      }
    }
  }
  return best
}
