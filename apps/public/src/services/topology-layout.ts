import type { TopologyEdge } from './topology-graph'
import type { NodeSize, Point } from './topology-simulation'
import { TopologyCanvas } from './topology-canvas'
import { expandLinks, hubPeers, solveTopologyLayout } from './topology-simulation'

const INITIAL_LAYOUT_MS = 700
const LAYOUT_UPDATE_MS = 300

interface CardFrame extends Point {
  width?: number
  height?: number
  compact?: number
  audio?: Point
}

export class TopologyLayout {
  private disposed = false
  private hasLaidOutNodes = false
  private animationFrame = 0
  private readonly renderer: TopologyCanvas
  private edges: TopologyEdge[] = []
  private readonly positions = new Map<string, CardFrame>()
  private nodeIds: readonly string[] = []
  private owners = new Map<string, string>()
  private sizes = new Map<string, NodeSize>()
  private signature = ''

  constructor(
    private readonly topology: HTMLElement,
    canvas: HTMLCanvasElement,
    private readonly nodeElements: Map<string, HTMLElement>,
    private readonly reduceMotion: boolean,
    private readonly isMobile: () => boolean,
  ) {
    this.renderer = new TopologyCanvas(canvas, reduceMotion)
  }

  private get bounds() {
    return { width: this.topology.clientWidth, height: this.topology.clientHeight, isMobile: this.isMobile() }
  }

  ensureNode(nodeId: string, index: number, total: number): void {
    if (this.disposed || this.positions.has(nodeId))
      return
    const { width, height } = this.bounds
    const angle = index / total * Math.PI * 2
    const radius = Math.min(width, height) * 0.12
    this.positions.set(nodeId, {
      x: width / 2 + Math.cos(angle) * radius,
      y: height / 2 + Math.sin(angle) * radius,
    })
  }

  removeNode(nodeId: string): void {
    this.positions.delete(nodeId)
    this.sizes.delete(nodeId)
  }

  updateGraph(edges: TopologyEdge[], signature: string, nodeIds: readonly string[] = [...this.nodeElements.keys()]): void {
    if (this.disposed)
      return
    this.edges = edges
    const orderChanged = nodeIds.length !== this.nodeIds.length
      || nodeIds.some((id, index) => id !== this.nodeIds[index] || !this.positions.has(id))
    if (orderChanged) {
      this.nodeIds = nodeIds
      nodeIds.forEach((id, index) => this.ensureNode(id, index, nodeIds.length))
    }
    const links = hubPeers(edges, this.sizes)
    const ownerChanged = links.size !== this.owners.size
      || [...links].some(([id, hub]) => this.owners.get(id) !== hub)
    if (orderChanged || signature !== this.signature || ownerChanged) {
      this.signature = signature
      this.startLayout()
      return
    }
    this.draw(performance.now())
    this.ensureFlowAnimation()
  }

  relayout(): void {
    if (!this.disposed)
      this.startLayout()
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.animationFrame)
    this.positions.clear()
    this.nodeElements.clear()
    this.renderer.clear()
  }

  private startLayout(): void {
    cancelAnimationFrame(this.animationFrame)
    this.animationFrame = 0

    // Measure the destination once, even if a previous transition was interrupted.
    // Clear the temporary sizes and render the first frame before the next paint.
    for (const element of this.nodeElements.values())
      clearFrameSize(element)
    const expanded = new Map<string, NodeSize>()
    const bounds = this.bounds
    const buttons = new Map<string, Point>()
    const compactNodes = new Set<string>()
    // Vue keeps existing cards mounted when the configuration is reordered.
    // Measure in configuration order, independent of registration order.
    const previousSizes = this.sizes
    this.sizes = new Map()
    for (const id of this.nodeIds) {
      const element = this.nodeElements.get(id)
      if (!element)
        continue
      const { width, height, left, top } = element.getBoundingClientRect()
      const size = { width, height, hub: element.hasAttribute('data-hub') }
      if (element.hasAttribute('data-compact'))
        compactNodes.add(id)
      const button = size.hub && element.querySelector('.audio-toggle')?.getBoundingClientRect()
      if (button) {
        // Follow the button centre relative to its card, independent of grid/flex layout.
        buttons.set(id, {
          x: button.left - left + (button.width - width) / 2,
          y: button.top - top + (button.height - height) / 2,
        })
      }
      const base = previousSizes.get(id)
      if (element.hasAttribute('data-expanded') && base) {
        expanded.set(id, size)
        this.sizes.set(id, base)
      }
      else {
        this.sizes.set(id, size)
      }
    }
    this.owners = hubPeers(this.edges, this.sizes)
    const resting = solveTopologyLayout(this.sizes, this.owners, bounds)
    // Resolve collisions at the final size so a neighbour cannot switch axes
    // halfway through a transition. Both cards and edges use the same frames.
    const target = expandLinks(resting, this.sizes, expanded, this.owners, bounds)
    const initial = new Map(this.positions)
    const duration = this.hasLaidOutNodes ? LAYOUT_UPDATE_MS : INITIAL_LAYOUT_MS
    // The page can render an empty graph before the first status snapshot.
    if (target.size && initial.size)
      this.hasLaidOutNodes = true
    const startedAt = performance.now()
    const animate = (timestamp: number): void => {
      const progress = this.reduceMotion || !target.size ? 1 : Math.min(1, Math.max(0, (timestamp - startedAt) / duration))
      const eased = 1 - (1 - progress) ** 3
      for (const [id, end] of target) {
        const element = this.nodeElements.get(id)
        const start = initial.get(id)
        if (!element || !start)
          continue
        const size = expanded.get(id) ?? this.sizes.get(id)!
        const width = start.width ?? size.width
        const height = start.height ?? size.height
        const compact = compactNodes.has(id) ? 1 : 0
        const fromCompact = start.compact ?? compact
        const audio = buttons.get(id)
        const frame: CardFrame = {
          x: start.x + (end.x - start.x) * eased,
          y: start.y + (end.y - start.y) * eased,
          width: width + (size.width - width) * eased,
          height: height + (size.height - height) * eased,
          compact: fromCompact + (compact - fromCompact) * eased,
        }
        if (audio)
          frame.audio = audio
        this.positions.set(id, frame)
        element.style.translate = `${frame.x}px ${frame.y}px`
        // Subpixel rounding of translated bounds must not hide unchanged details.
        if (fromCompact === compact && Math.abs(width - size.width) < 0.01 && Math.abs(height - size.height) < 0.01)
          continue
        if (progress === 1) {
          clearFrameSize(element)
          continue
        }
        element.style.minWidth = `${frame.width}px`
        element.style.maxWidth = `${frame.width}px`
        element.style.height = `${frame.height}px`
        element.style.setProperty('--node-compact', String(frame.compact))
        element.toggleAttribute('data-resizing', true)
        if (audio)
          frame.audio = moveButton(element, start.audio ?? audio, audio, eased)
      }
      this.draw(timestamp)
      if (progress < 1) {
        this.animationFrame = requestAnimationFrame(animate)
        return
      }
      this.animationFrame = 0
      this.ensureFlowAnimation()
    }
    animate(startedAt)
  }

  private ensureFlowAnimation(): void {
    if (this.animationFrame || !this.shouldAnimateFlow())
      return
    const animate = (timestamp: number): void => {
      this.draw(timestamp)
      this.animationFrame = this.shouldAnimateFlow() ? requestAnimationFrame(animate) : 0
    }
    this.animationFrame = requestAnimationFrame(animate)
  }

  private shouldAnimateFlow(): boolean {
    return !this.reduceMotion && this.edges.some(edge => edge.connected)
  }

  private draw(timestamp: number): void {
    this.renderer.draw(this.topology.clientWidth, this.topology.clientHeight, this.edges, this.positions, timestamp)
  }
}

function moveButton(element: HTMLElement, from: Point, to: Point, eased: number): Point {
  const x = from.x + (to.x - from.x) * eased
  const y = from.y + (to.y - from.y) * eased
  element.style.setProperty('--button-x', `${x}px`)
  element.style.setProperty('--button-y', `${y}px`)
  return { x, y }
}

function clearFrameSize(element: HTMLElement) {
  element.style.minWidth = ''
  element.style.maxWidth = ''
  element.style.height = ''
  if (!element.hasAttribute('data-resizing'))
    return
  element.removeAttribute('data-resizing')
  element.style.removeProperty('--button-x')
  element.style.removeProperty('--button-y')
  element.style.removeProperty('--node-compact')
}
