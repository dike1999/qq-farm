<script setup lang="ts">
import DeviceProtocolCard from '@/components/settings/DeviceProtocolCard.vue'
import StorageSettingsCard from '@/components/settings/StorageSettingsCard.vue'

interface SelectOption<T = string | number> {
  label: string
  value: T
}

interface DeviceProtocolConfig {
  enabled: boolean
  userAgent: string
  deviceModel: string
  deviceBrand: string
  deviceMac: string
  deviceId: string
  imei: string
}

defineProps<{
  deviceProtocolLoading: boolean
  deviceProtocolSaving: boolean
  logPurging: boolean
  deviceProtocolPresetOptions: SelectOption[]
}>()

const emit = defineEmits<{
  applyDevicePreset: [value: string | number | undefined]
  randomMac: []
  randomDeviceId: []
  randomImei: []
  saveDeviceProtocol: []
  purgeLogs: []
}>()

const deviceProtocolForm = defineModel<DeviceProtocolConfig>('deviceProtocolForm', { required: true })
const selectedDevicePreset = defineModel<string>('selectedDevicePreset', { required: true })
</script>

<template>
  <div class="space-y-4">
    <h3 class="text-lg text-gray-900 font-bold dark:text-gray-100">
      用户管理
    </h3>

    <div class="space-y-4">
      <DeviceProtocolCard
        v-model:form="deviceProtocolForm"
        v-model:selected-preset="selectedDevicePreset"
        :loading="deviceProtocolLoading"
        :saving="deviceProtocolSaving"
        :preset-options="deviceProtocolPresetOptions"
        @apply-preset="value => emit('applyDevicePreset', value)"
        @random-mac="emit('randomMac')"
        @random-device-id="emit('randomDeviceId')"
        @random-imei="emit('randomImei')"
        @save="emit('saveDeviceProtocol')"
      />

      <StorageSettingsCard :purging="logPurging" @purge="emit('purgeLogs')" />
    </div>
  </div>
</template>
