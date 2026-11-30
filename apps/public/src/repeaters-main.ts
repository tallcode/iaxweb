import { createApp } from 'vue'
import RepeatersPage from './pages/RepeatersPage.vue'
import { parseRepeaterList } from './repeater-data'
import './site-layout.css'
import './pages/RepeatersPage.css'

const data = parseRepeaterList(document.getElementById('repeater-list-data')?.textContent ?? '')

createApp(RepeatersPage, {
  title: data?.name ?? document.title,
  repeaters: data?.itemListElement ?? [],
}).mount('#app')
