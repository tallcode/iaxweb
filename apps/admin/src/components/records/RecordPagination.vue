<script setup lang="ts">
import { computed } from 'vue'
import { useRecordsQueryContext } from '../../composables/records/use-records-context'
import AdminPagination from '../AdminPagination.vue'

const { state, actions } = useRecordsQueryContext()
const { currentPage, pageCount, disabled } = state
const { changePage, goToPage } = actions
const pageInput = computed({ get: () => state.pageInput.value, set: actions.setPageInput })
</script>

<template>
  <AdminPagination v-model:page-input="pageInput" :current-page="currentPage" :page-count="pageCount" :disabled="disabled" @change-page="changePage" @go-to-page="goToPage" />
</template>
