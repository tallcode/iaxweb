<script setup lang="ts">
import type { RepeaterList } from '../repeater-data'
import { SiteFooter, SiteHeader } from '../components/site-layout'

defineProps<{
  title: string
  repeaters: RepeaterList['itemListElement']
}>()
</script>

<template>
  <SiteHeader />
  <main class="repeaters">
    <header class="page-heading">
      <h1>{{ title }}</h1>
    </header>
    <ul v-if="repeaters.length" class="repeater-list" role="list">
      <li v-for="(repeater, index) in repeaters" :key="index">
        <a class="repeater-card" href="/topology">
          <h2 class="repeater-name">{{ repeater.name }}</h2>
          <dl class="repeater-details">
            <div
              v-for="property in repeater.additionalProperty"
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
  </main>
  <SiteFooter />
</template>
