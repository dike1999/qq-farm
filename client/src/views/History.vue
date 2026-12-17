<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { onMounted, ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

interface HistoryEvent {
  id: string
  at: number
  category: string
  level: 'info' | 'warn' | 'error'
  message: string
}

const PAGE_SIZE = 100
const accountStore = useAccountStore()
const { currentAccountId } = storeToRefs(accountStore)

const days = ref<string[]>([])
const day = ref('')
const events = ref<HistoryEvent[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const errorMessage = ref('')
const hasMore = ref(false)
const offset = ref(0)

function readSortOrder(): 'desc' | 'asc' {
  try {
    return localStorage.getItem('history-sort-order') === 'asc' ? 'asc' : 'desc'
  }
  catch {
    return 'desc'
  }
}

const sortOrder = ref<'desc' | 'asc'>(readSortOrder())
watch(sortOrder, (value) => {
  try { localStorage.setItem('history-sort-order', value) }
  catch {}
  void load(day.value)
})

function formatTime(at: number) {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
}

async function fetchPage(reset: boolean) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId) {
    events.value = []
    return
  }
  if (reset) {
    loading.value = true
    offset.value = 0
  }
  else {
    loadingMore.value = true
  }
  errorMessage.value = ''
  try {
    const res = await api.get('/api/automation-history', {
      params: {
        ...(day.value ? { day: day.value } : {}),
        order: sortOrder.value,
        limit: PAGE_SIZE,
        offset: offset.value,
      },
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(res.data?.error || '读取失败')
    const data = res.data.data || {}
    days.value = data.days || []
    day.value = data.day || ''
    const rows = data.events || []
    events.value = reset ? rows : [...events.value, ...rows]
    offset.value = events.value.length
    hasMore.value = data.hasMore === true
  }
  catch (error: any) {
    errorMessage.value = error?.response?.data?.error || error?.message || '读取失败'
    if (reset)
      events.value = []
  }
  finally {
    loading.value = false
    loadingMore.value = false
  }
}

function load(targetDay = '') {
  day.value = targetDay
  return fetchPage(true)
}

function loadMore() {
  if (!hasMore.value || loading.value || loadingMore.value)
    return
  return fetchPage(false)
}

onMounted(() => load())
watch(currentAccountId, () => load())
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-xl text-gray-900 font-bold dark:text-gray-100">
          自动化历史
        </h1>
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
          长期保留每天自动收获、种植、帮忙、任务等动作，重启服务不会丢失。
        </p>
      </div>
      <div class="flex items-center gap-2">
        <div class="flex rounded-lg bg-gray-100 p-1 text-xs dark:bg-gray-700">
          <button
            class="rounded-md px-2 py-1 transition"
            :class="sortOrder === 'desc' ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-600 dark:text-white' : 'text-gray-500 dark:text-gray-300'"
            @click="sortOrder = 'desc'"
          >
            最新在前
          </button>
          <button
            class="rounded-md px-2 py-1 transition"
            :class="sortOrder === 'asc' ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-600 dark:text-white' : 'text-gray-500 dark:text-gray-300'"
            @click="sortOrder = 'asc'"
          >
            最早在前
          </button>
        </div>
        <button
          class="rounded-lg bg-gray-100 px-3 py-1.5 text-sm text-gray-700 transition hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
          :disabled="loading"
          @click="load(day)"
        >
          刷新
        </button>
      </div>
    </header>

    <div v-if="days.length" class="flex flex-wrap gap-2">
      <button
        v-for="item in days"
        :key="item"
        class="rounded-full px-3 py-1 text-xs font-medium transition"
        :class="item === day
          ? 'bg-emerald-600 text-white'
          : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300'"
        @click="load(item)"
      >
        {{ item }}
      </button>
    </div>

    <p v-if="errorMessage" class="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">
      {{ errorMessage }}
    </p>

    <div v-if="loading" class="rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      加载中…
    </div>

    <div v-else-if="!events.length" class="rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow dark:bg-gray-800">
      这一天还没有自动化记录。
    </div>

    <template v-else>
      <ol class="space-y-2">
        <li
          v-for="event in events"
          :key="event.id"
          class="grid items-center gap-3 rounded-xl bg-white px-4 py-3 shadow-sm dark:bg-gray-800"
          style="grid-template-columns: 5.5rem 5.5rem minmax(0, 1fr);"
        >
          <span class="text-left text-xs text-gray-400 font-mono tabular-nums">
            {{ formatTime(event.at) }}
          </span>
          <span
            class="rounded px-1.5 py-0.5 text-center text-[10px] font-medium"
            :class="event.level === 'error'
              ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
              : event.level === 'warn'
                ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'"
          >
            {{ event.category }}
          </span>
          <span class="min-w-0 text-sm text-gray-800 dark:text-gray-200">
            {{ event.message }}
          </span>
        </li>
      </ol>

      <div v-if="hasMore" class="flex justify-center pt-1">
        <button
          class="rounded-lg bg-gray-100 px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-200 disabled:opacity-60 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
          :disabled="loadingMore"
          @click="loadMore"
        >
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </template>
  </div>
</template>
