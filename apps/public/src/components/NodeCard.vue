<script setup lang="ts">
import type { PublicNodeStatus, TransmitSource } from '@iaxweb/contracts'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { audioPlayerKey } from '../services/audio-player'
import { startSpectrum } from './spectrum-meter'

const props = defineProps<{
  isMobile: boolean
  node: PublicNodeStatus
  nodeId: string
  touchExpanded: boolean
}>()

const emit = defineEmits<{
  toggleAudio: []
  preview: []
  layoutChange: []
  register: [nodeId: string, element: HTMLElement | null]
}>()

const cardElement = ref<HTMLElement | null>(null)
const spectrumElement = ref<HTMLElement | null>(null)
const audioPlayer = inject(audioPlayerKey)!
const isPlaying = computed(() => audioPlayer.playingNodeId === props.nodeId)
const connecting = computed(() => isPlaying.value && audioPlayer.isConnecting)
let pointerDownAt = 0
let startX = 0
let startY = 0
let activePointerId: number | undefined

const MOVE_TOLERANCE = 10
const TAP_MAXIMUM_MS = 400
const MODE_BADGES = [{ mode: 'FM', label: 'F' }, { mode: 'C4FM', label: 'C' }]

const isHub = computed(() => props.node.TYPE === 'HUB')
const isOnline = computed(() => props.node.ONLINE === true)
const transmitSource = computed(() => isOnline.value && !isHub.value ? props.node.TX_SOURCE ?? null : null)
const hasAudio = computed(() => isHub.value && props.node.AUDIO === true)
const showListenerCount = computed(() => isOnline.value && hasAudio.value)
const listenerSummary = computed(() => {
  const listeners = props.node.LISTENERS ?? 0
  const count = Number.isInteger(listeners) && listeners >= 0 ? listeners : 0
  return `${count} 人收听中`
})
const hovered = ref(false)
const focused = ref(false)
const wantsCompact = computed(() => isHub.value
  ? props.isMobile && !props.touchExpanded
  : !props.touchExpanded && !hovered.value && !focused.value)
const compact = ref(wantsCompact.value)
const showDetails = computed(() => !compact.value && (!isHub.value || props.isMobile))
const shortName = computed(() => props.node.NAME || props.nodeId)
const displayName = computed(() => compact.value
  ? shortName.value
  : props.node.DESC || shortName.value)
const repeaterModes = computed(() => {
  if (props.node.TYPE !== 'REPEATER' || !props.node.MODE)
    return []
  const configuredModes = new Set(props.node.MODE.map(mode => mode.trim().toUpperCase()))
  return MODE_BADGES.filter(({ mode }) => configuredModes.has(mode))
})
const cardClasses = computed(() => [
  'node',
  isHub.value ? 'hub' : 'repeater',
  isOnline.value ? 'online' : 'offline',
  transmitSource.value ? `tx-${transmitSource.value}` : '',
  hasAudio.value ? 'has-audio' : '',
])
const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  month: '2-digit',
  second: '2-digit',
})
const lastTx = computed(() => props.node.LAST_TX_AT ? timeFormatter.format(new Date(props.node.LAST_TX_AT)) : null)
const showLastTx = computed(() => !isHub.value && (!props.isMobile || (showDetails.value && !transmitSource.value)))
const ariaLabel = computed(() => [
  `${props.nodeId} ${displayName.value}`,
  ...(isHub.value ? ['HUB'] : repeaterModes.value.map(({ mode }) => mode)),
  connecting.value ? '连接中…' : showListenerCount.value ? listenerSummary.value : isOnline.value ? '在线' : '离线',
  ...(transmitSource.value ? [transmitLabel(transmitSource.value)] : []),
  ...(showLastTx.value ? [lastTx.value ? `上次发射 ${lastTx.value}` : '暂无发射记录'] : []),
].join('，'))

onMounted(() => emit('register', props.nodeId, cardElement.value))
// On a tap switch, both cards wait for the outgoing details to fade so
// shrinking and growing share the same layout animation.
watch(wantsCompact, async (next, _, onCleanup) => {
  const card = cardElement.value
  if (card && (next || props.touchExpanded)) {
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    await nextTick()
    if (cancelled)
      return
    const outgoing = next ? card : card.parentElement?.querySelector('.node[data-fading]')
    if (outgoing?.getAnimations && !outgoing.hasAttribute('data-resizing')) {
      const fades = outgoing.getAnimations({ subtree: true })
        .filter(animation => 'transitionProperty' in animation && animation.transitionProperty === 'opacity')
      await Promise.allSettled(fades.map(animation => animation.finished))
    }
    if (cancelled)
      return
  }
  compact.value = next
})
watch([compact, showDetails, displayName, hasAudio], () => emit('layoutChange'), { flush: 'post' })
onBeforeUnmount(() => emit('register', props.nodeId, null))

watchEffect((onCleanup) => {
  const element = spectrumElement.value
  if (!element || !isPlaying.value)
    return
  const connection = audioPlayer.attachAnalyser()
  if (!connection)
    return
  const stopSpectrum = startSpectrum(element, connection.analyser)
  onCleanup(() => {
    stopSpectrum()
    connection.detach()
  })
}, { flush: 'post' })

function leaveCard(): void {
  if (!hovered.value)
    return
  // Resizing and moving the card can send a transient pointerleave in the
  // same frame. Check the hit area after the layout has settled.
  requestAnimationFrame(() => {
    if (!cardElement.value?.matches(':hover'))
      hovered.value = false
  })
}

function preventTouchMenu(event: TouchEvent): void {
  // Pointer events drive the card. Keep native taps on the audio control.
  if (event.cancelable && event.touches.length === 1 && !(event.target as Element).closest('.audio-toggle'))
    event.preventDefault()
}

function startTouch(event: PointerEvent): void {
  if (!event.isPrimary || event.button !== 0 || (!props.isMobile && event.pointerType === 'mouse'))
    return
  if (isHub.value && (!props.isMobile || (event.target as Element).closest('.audio-toggle')))
    return

  activePointerId = event.pointerId
  pointerDownAt = event.timeStamp
  startX = event.clientX
  startY = event.clientY
  cardElement.value?.setPointerCapture?.(event.pointerId)
}

function moveTouch(event: PointerEvent): void {
  if (activePointerId === event.pointerId && Math.hypot(event.clientX - startX, event.clientY - startY) > MOVE_TOLERANCE)
    cancelTouch(event)
}

function endTouch(event: PointerEvent): void {
  moveTouch(event)
  if (activePointerId !== event.pointerId)
    return
  activePointerId = undefined
  if (event.timeStamp - pointerDownAt <= TAP_MAXIMUM_MS)
    emit('preview')
}

function cancelTouch(event: PointerEvent): void {
  if (activePointerId === event.pointerId)
    activePointerId = undefined
}

function transmitLabel(value: TransmitSource): string {
  if (value === 'local')
    return '本地发射'
  if (value === 'remote')
    return '远程发射'
  if (value === 'system')
    return '系统发射'
  return ''
}
</script>

<template>
  <component
    :is="isHub ? 'article' : 'button'"
    ref="cardElement"
    :type="isHub ? undefined : 'button'"
    :class="cardClasses"
    :data-hub="isHub ? '' : undefined"
    :data-compact="compact ? '' : undefined"
    :data-fading="wantsCompact && !compact ? '' : undefined"
    :data-expanded="showDetails ? '' : undefined"
    :aria-label="ariaLabel"
    :aria-expanded="!isHub || isMobile ? showDetails : undefined"
    @pointerenter="hovered = !isHub && !isMobile && $event.pointerType === 'mouse'"
    @pointerleave="leaveCard"
    @pointercancel="cancelTouch"
    @lostpointercapture="cancelTouch"
    @touchstart="preventTouchMenu"
    @pointerdown="startTouch"
    @pointermove="moveTouch"
    @pointerup="endTouch"
    @focus="focused = !isHub && ($event.target as HTMLElement).matches(':focus-visible')"
    @blur="focused = false"
    @keydown.esc="focused = hovered = false"
    @click="!isHub && $event.detail === 0 && (focused = true)"
  >
    <span class="node-name">
      <span v-if="displayName !== shortName" class="node-name-text node-short-name" aria-hidden="true">{{ shortName }}</span>
      <span class="node-name-text">{{ displayName }}</span>
      <span v-if="repeaterModes.length" class="node-modes" aria-hidden="true">
        <span v-for="{ mode, label } in repeaterModes" :key="mode" class="node-mode" :data-mode="mode" :title="`此中继支持 ${mode} 模式`">
          <span class="node-mode-letter">{{ label }}</span>
        </span>
      </span>
    </span>
    <span class="node-footer" :aria-hidden="!isHub && isMobile && !showDetails">
      <span class="node-details">
        <span v-if="!isHub" class="node-meta">
          <span class="node-frequency">{{ node.FREQ || '频率未配置' }}</span>
        </span>
        <span class="node-status">
          <span class="node-state">
            <span v-if="connecting" class="online-label">连接中…</span>
            <span v-else-if="showListenerCount" class="online-label listener-count">{{ listenerSummary }}</span>
            <span v-else-if="transmitSource" class="tx-label">{{ transmitLabel(transmitSource) }}</span>
            <span v-else class="online-label">{{ isOnline ? '在线' : '离线' }}</span>
          </span>
          <template v-if="showLastTx">
            <time v-if="lastTx" :datetime="node.LAST_TX_AT || undefined"><span class="node-time-prefix">上次 </span>{{ lastTx }}</time>
            <span v-else>暂无发射记录</span>
          </template>
        </span>
      </span>
      <span v-if="hasAudio" class="node-audio" :class="{ 'is-playing': isPlaying }">
        <span v-if="!compact" ref="spectrumElement" class="spectrum" aria-hidden="true" />
        <button
          class="audio-toggle"
          type="button"
          :aria-label="connecting ? '取消连接' : isPlaying ? '停止播放' : '播放音频'"
          :aria-pressed="isPlaying"
          @click="emit('toggleAudio')"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
            <rect v-if="isPlaying" x="3.5" y="3.5" width="9" height="9" rx="1" />
            <path v-else d="M5.25 3L13.5 8 5.25 13Z" />
          </svg>
        </button>
      </span>
    </span>
  </component>
</template>

<style src="./NodeCard.css"></style>
