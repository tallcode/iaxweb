<script setup lang="ts">
import type { RepeaterEvent, RepeaterList } from '../repeater-data'
import { computed } from 'vue'
import { SiteFooter, SiteHeader } from '../components/site-layout'

const props = defineProps<{
  title: string
  repeaters: RepeaterList['itemListElement']
  events: RepeaterEvent[]
}>()

const shortTitle = '联网中继列表'
const titlePrefix = computed(() => props.title.endsWith(shortTitle) ? props.title.slice(0, -shortTitle.length) : '')

const rows = computed(() => props.repeaters.map(({ name, additionalProperty }) => {
  const modes = additionalProperty.find(property => property.propertyID === 'mode')?.value
  return {
    name,
    modes: modes?.length ? modes : ['未配置'],
    details: additionalProperty.filter(property => property.propertyID !== 'mode'),
  }
}))

function formatEventDate(date: string): string {
  const [year, month, day] = date.split('-')
  return `${year}年${month}月${day}日`
}
</script>

<template>
  <SiteHeader />
  <main class="repeaters">
    <header class="page-heading">
      <h1><span v-if="titlePrefix" class="repeater-title-prefix">{{ titlePrefix }}</span>{{ titlePrefix ? shortTitle : title }}</h1>
    </header>
    <ul v-if="rows.length" class="repeater-list" role="list">
      <li v-for="(repeater, index) in rows" :key="index">
        <a class="repeater-card" href="/topology">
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
              <dt>{{ property.name }}</dt>
              <dd>{{ property.value }}</dd>
            </div>
          </dl>
        </a>
      </li>
    </ul>
    <p v-else class="repeater-empty">
      暂无中继台资料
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
  <SiteFooter />
</template>
