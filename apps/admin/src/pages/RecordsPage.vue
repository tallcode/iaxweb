<script setup lang="ts">
import { ref } from 'vue'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import DeleteRecordDialog from '../components/records/DeleteRecordDialog.vue'
import RecordCardList from '../components/records/RecordCardList.vue'
import RecordFilters from '../components/records/RecordFilters.vue'
import RecordPagination from '../components/records/RecordPagination.vue'
import RecordTable from '../components/records/RecordTable.vue'
import SpeakerRecognitionDialog from '../components/records/SpeakerRecognitionDialog.vue'
import { provideRecords } from '../composables/records/use-records-context'
import { useRecordsPage } from '../composables/records/use-records-page'

const props = defineProps<{ initialCallsign?: string }>()
const context = useRecordsPage({
  initialCallsign: props.initialCallsign ?? '',
  onNavigate: () => window.scrollTo({ behavior: 'smooth', top: 0 }),
})
provideRecords(context)
const { loggingOut, controlsDisabled, logout } = context
const filters = ref<InstanceType<typeof RecordFilters>>()
</script>

<template>
  <div class="min-h-dvh bg-slate-950 text-slate-100">
    <AdminPageHeader :logging-out="loggingOut" :disabled="controlsDisabled" @logout="logout" />
    <main :inert="loggingOut" class="records-main mx-auto flex min-h-dvh w-full max-w-screen-2xl flex-col px-4 sm:px-6 lg:px-8">
      <RecordFilters ref="filters" />
      <div role="region" aria-label="识别记录" class="flex-1">
        <RecordCardList />
        <RecordTable />
      </div>
      <RecordPagination />
    </main>
    <DeleteRecordDialog @focus-search="filters?.focusSearch()" />
    <SpeakerRecognitionDialog />
  </div>
</template>
