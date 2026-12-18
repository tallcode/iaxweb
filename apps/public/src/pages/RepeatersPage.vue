<script setup lang="ts">
import { formatRepeaterEventDate, parseRepeaterEvents, parseRepeaterList, REPEATER_NOTES, REPEATER_PAGE_TITLE } from '@iaxweb/contracts'

const directory = parseRepeaterList(document.getElementById('repeater-list-data')?.textContent ?? '')
const events = parseRepeaterEvents(document.getElementById('repeater-events-data')?.textContent ?? '')

const shortTitle = '联网中继列表'
const title = directory?.name ?? REPEATER_PAGE_TITLE
const titlePrefix = title.endsWith(shortTitle) ? title.slice(0, -shortTitle.length) : ''

const rows = (directory?.itemListElement ?? []).map(({ name, additionalProperty }) => {
  const modes = additionalProperty.find(property => property.propertyID === 'mode')?.value
  return {
    name,
    modes: modes?.length ? modes : ['未配置'],
    details: additionalProperty.filter(property => property.propertyID !== 'mode'),
  }
})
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
    <p v-else class="repeater-empty">
      暂无中继台资料
    </p>
    <p v-if="rows.length" class="repeater-note">
      <template v-for="(note, index) in REPEATER_NOTES" :key="note">
        <br v-if="index">* {{ note }}
      </template>
    </p>
    <section v-if="events.length" class="repeater-timeline" aria-labelledby="repeater-timeline-title">
      <h2 id="repeater-timeline-title">
        中继大事记
      </h2>
      <ol class="repeater-timeline-list" role="list">
        <li v-for="(event, index) in events" :key="index" class="repeater-timeline-event">
          <time :datetime="event.date">{{ formatRepeaterEventDate(event.date) }}</time>
          <p>{{ event.description }}</p>
        </li>
      </ol>
    </section>
  </main>
</template>

<style src="./RepeatersPage.css"></style>
