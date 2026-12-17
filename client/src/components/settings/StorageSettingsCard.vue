<script setup lang="ts">
import BaseButton from '@/components/ui/BaseButton.vue'

defineProps<{
  purging: boolean
}>()

const emit = defineEmits<{
  purge: []
}>()
</script>

<template>
  <div class="border border-gray-200 rounded-lg bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
    <h4 class="mb-3 flex items-center gap-2 text-base text-gray-900 font-bold dark:text-gray-100">
      <div class="i-carbon-data-base" />
      日志存储
    </h4>

    <div class="mb-3 rounded-lg bg-gray-50 p-3 text-xs text-gray-600 dark:bg-gray-700/40 dark:text-gray-300">
      只清理运行日志（服务端 combined / error 与桌面端启动日志）。账号登录信息、自动化配置、历史记录与统计数据都不会被删除。
    </div>

    <BaseButton variant="danger" size="sm" :loading="purging" @click="emit('purge')">
      清理日志
    </BaseButton>
  </div>
</template>
