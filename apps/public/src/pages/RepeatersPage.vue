<script setup lang="ts">
import type { RepeaterPageData } from '../repeater-data'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { parseRepeaterEvents, parseRepeaterList, readRepeaterPageData, REPEATER_PAGE_TITLE } from '../repeater-data'

const emit = defineEmits<{ pageReady: [] }>()
const directory = shallowRef(readEmbeddedDirectory())
const state = ref<'loading' | 'ready' | 'error'>(directory.value ? 'ready' : 'loading')
let request: AbortController | undefined

const shortTitle = '联网中继列表'
const title = computed(() => directory.value?.list.name ?? REPEATER_PAGE_TITLE)
const titlePrefix = computed(() => title.value.endsWith(shortTitle) ? title.value.slice(0, -shortTitle.length) : '')
const events = computed(() => directory.value?.events ?? [])

const rows = computed(() => (directory.value?.list.itemListElement ?? []).map(({ name, additionalProperty }) => {
  const modes = additionalProperty.find(property => property.propertyID === 'mode')?.value
  return {
    name,
    modes: modes?.length ? modes : ['未配置'],
    details: additionalProperty.filter(property => property.propertyID !== 'mode'),
  }
}))

onMounted(() => {
  emit('pageReady')
  if (!directory.value)
    void load()
})
onBeforeUnmount(() => request?.abort())

function readEmbeddedDirectory(): RepeaterPageData | undefined {
  const events = document.getElementById('repeater-events-data')
  if (!events)
    return undefined
  const list = parseRepeaterList(document.getElementById('repeater-list-data')?.textContent ?? '')
  if (list)
    return { list, events: parseRepeaterEvents(events.textContent ?? '') }
}

async function load(): Promise<void> {
  const controller = new AbortController()
  request = controller
  state.value = 'loading'
  try {
    const response = await fetch('/api/repeaters', { signal: controller.signal })
    if (!response.ok)
      throw new Error('Repeater directory request failed')
    const data = readRepeaterPageData(await response.json())
    if (!data)
      throw new Error('Invalid repeater directory data')
    directory.value = data
    state.value = 'ready'
  }
  catch {
    if (!controller.signal.aborted)
      state.value = 'error'
  }
}

function formatEventDate(date: string): string {
  const [year, month, day] = date.split('-')
  return `${year}年${month}月${day}日`
}
</script>

<template>
  <main class="repeaters">
    <header class="page-heading">
      <h1><span v-if="titlePrefix" class="repeater-title-prefix">{{ titlePrefix }}</span>{{ titlePrefix ? shortTitle : title }}</h1>
    </header>
    <ul v-if="rows.length" class="repeater-list" role="list">
      <li v-for="(repeater, index) in rows" :key="index">
        <RouterLink class="repeater-card" to="/topology">
          <div class="repeater-identity">
            <h2 class="repeater-name">{{ repeater.name }}</h2>
            <ul class="repeater-modes" role="list" aria-label="模式">
              <li v-for="(mode, modeIndex) in repeater.modes" :key="modeIndex" class="repeater-mode" :data-mode="mode">
                {{ mode }}
              </li>
            </ul>
          </div>
          <dl class="repeater-details">
            <div
              v-for="property in repeater.details"
              :key="property.propertyID"
              :class="{ 'repeater-frequency': property.propertyID === 'frequency' }"
            >
              <dt>{{ property.propertyID === 'frequency' ? '下行频率' : property.name }}</dt>
              <dd>{{ property.value }}</dd>
            </div>
          </dl>
        </RouterLink>
      </li>
    </ul>
    <p v-else-if="state === 'loading'" class="repeater-empty" role="status">
      正在加载中继台资料…
    </p>
    <div v-else-if="state === 'error'" class="repeater-empty" role="status">
      暂时无法加载中继台资料。
      <button type="button" @click="load">
        重试
      </button>
    </div>
    <p v-else class="repeater-empty">
      暂无中继台资料
    </p>
    <p v-if="rows.length" class="repeater-note">
      * 下行频率即用户电台的接收频率。上行频率（用户电台发射频率）= 下行频率 + 表中频差（保留正负号）。<br>
      * TSQ 表示 FM 收发均需启用亚音（CTCSS），亚音频率以表中标注为准。<br>
      * 用 FM 接收 C4FM/FM 双模式中继时，启用接收亚音可避免接收机因 C4FM 信号而误开静噪门。
    </p>
    <section v-if="events.length" class="repeater-timeline" aria-labelledby="repeater-timeline-title">
      <h2 id="repeater-timeline-title">
        中继大事记
      </h2>
      <ol class="repeater-timeline-list" role="list">
        <li v-for="(event, index) in events" :key="index" class="repeater-timeline-event">
          <time :datetime="event.date">{{ formatEventDate(event.date) }}</time>
          <p>{{ event.description }}</p>
        </li>
      </ol>
    </section>
  </main>
</template>

<style src="./RepeatersPage.css"></style>
