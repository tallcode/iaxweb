<script setup lang="ts">
import { nodesInConfigOrder } from '@iaxweb/contracts'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ListeningAgreement from '../components/ListeningAgreement.vue'
import NodeCard from '../components/NodeCard.vue'
import { useMobileLayout } from '../composables/use-mobile-layout'
import { statusConnectionMessages } from '../services/status-presentation'
import { buildTopologyEdges, createTopologySignature } from '../services/topology-graph'
import { TopologyLayout } from '../services/topology-layout'
import { useStatusStore } from '../stores/status-store'

const { connectionState, statusSnapshot } = storeToRefs(useStatusStore())
const agreement = ref<InstanceType<typeof ListeningAgreement>>()
const topologyElement = ref<HTMLElement | null>(null)
const edgeCanvas = ref<HTMLCanvasElement | null>(null)
const isMobile = useMobileLayout()
const PREVIEW_MS = 5_000
const touchPreview = ref<string>()
let previewTimer: ReturnType<typeof setTimeout> | undefined
const nodeElements = new Map<string, HTMLElement>()
let topologyLayout: TopologyLayout | undefined
let resizeObserver: ResizeObserver | undefined
let topologyHeight = 0
let topologyWidth = 0

const nodeIds = computed(() => nodesInConfigOrder(statusSnapshot.value).map(([id]) => id))
const statusMessage = computed(() => statusConnectionMessages[connectionState.value] || (nodeIds.value.length ? '' : '暂无节点数据'))

onMounted(() => {
  if (topologyElement.value && edgeCanvas.value) {
    topologyWidth = topologyElement.value.clientWidth
    topologyHeight = topologyElement.value.clientHeight
    topologyLayout = new TopologyLayout(
      topologyElement.value,
      edgeCanvas.value,
      nodeElements,
      matchMedia('(prefers-reduced-motion: reduce)').matches,
      () => isMobile.value,
    )
    resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry)
        return
      const width = Math.round(entry.contentRect.width)
      const height = Math.round(entry.contentRect.height)
      if (width === topologyWidth && height === topologyHeight)
        return
      topologyWidth = width
      topologyHeight = height
      topologyLayout?.relayout()
    })
    resizeObserver.observe(topologyElement.value)
  }
  void updateTopologyGraph()
})

onBeforeUnmount(() => {
  clearTimeout(previewTimer)
  resizeObserver?.disconnect()
  topologyLayout?.dispose()
  topologyLayout = undefined
})

watch([statusSnapshot, isMobile], () => void updateTopologyGraph())
watch(isMobile, () => clearPreview())

function clearPreview(): void {
  clearTimeout(previewTimer)
  touchPreview.value = undefined
}

function previewNode(nodeId: string): void {
  clearTimeout(previewTimer)
  touchPreview.value = nodeId
  previewTimer = setTimeout(clearPreview, PREVIEW_MS)
}

function registerNodeElement(nodeId: string, element: HTMLElement | null): void {
  if (element) {
    nodeElements.set(nodeId, element)
  }
  else {
    if (touchPreview.value === nodeId)
      clearPreview()
    topologyLayout?.removeNode(nodeId)
    nodeElements.delete(nodeId)
  }
}

async function updateTopologyGraph(): Promise<void> {
  await nextTick()
  if (!topologyLayout)
    return
  const ids = nodeIds.value
  const edges = buildTopologyEdges(statusSnapshot.value)
  topologyLayout.updateGraph(edges, createTopologySignature(ids, edges, isMobile.value), ids)
}
</script>

<template>
  <main ref="topologyElement" class="topology" aria-label="AllStarLink 节点连接拓扑">
    <canvas ref="edgeCanvas" class="edges" aria-hidden="true" />
    <TransitionGroup
      tag="div"
      class="nodes"
      name="topology-node"
      @contextmenu.capture.prevent
      @selectstart.capture.prevent
      @dragstart.capture.prevent
    >
      <NodeCard
        v-for="nodeId in nodeIds"
        :key="`${nodeId}:${statusSnapshot[nodeId]!.TYPE}`"
        :is-mobile="isMobile"
        :node="statusSnapshot[nodeId]!"
        :node-id="nodeId"
        :touch-expanded="touchPreview === nodeId"
        @preview="previewNode(nodeId)"
        @register="registerNodeElement"
        @layout-change="topologyLayout?.relayout()"
        @toggle-audio="agreement?.toggle(nodeId)"
      />
    </TransitionGroup>
    <ListeningAgreement ref="agreement" />
    <p v-if="statusMessage" class="topology-status" :class="{ 'has-nodes': nodeIds.length }" role="status">
      {{ statusMessage }}
    </p>
  </main>
</template>

<style src="./TopologyPage.css"></style>
