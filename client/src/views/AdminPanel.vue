<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AdminAlertModal from '@/components/admin/AdminAlertModal.vue'
import AdminPanelHeader from '@/components/admin/AdminPanelHeader.vue'
import AdminSystemConfigConfirmModals from '@/components/admin/AdminSystemConfigConfirmModals.vue'
import AdminSystemPanel from '@/components/admin/AdminSystemPanel.vue'
import { useAdminSystemConfig } from '@/composables/useAdminSystemConfig'

const modalVisible = ref(false)
const modalConfig = ref({
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  isAlert: true,
})

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  modalConfig.value = {
    title: type === 'danger' ? '错误' : '提示',
    message,
    type,
    isAlert: true,
  }
  modalVisible.value = true
}

const {
  systemConfigSaving,
  wxConfigSaving,
  showResetSystemConfirm,
  showSaveSystemConfirm,
  showResetWxConfigConfirm,
  showSaveWxConfigConfirm,
  localSystemConfig,
  defaultSystemConfig,
  localWxConfig,
  platformOptions,
  osOptions,
  loadWxConfig,
  handleSaveWxConfig,
  handleResetWxConfig,
  openResetWxConfigConfirm,
  openSaveWxConfigConfirm,
  loadSystemConfig,
  handleSaveSystemConfig,
  handleResetSystemConfig,
  openResetSystemConfirm,
  openSaveSystemConfirm,
} = useAdminSystemConfig({ showAlert })

onMounted(() => {
  loadSystemConfig()
  loadWxConfig()
})
</script>

<template>
  <div class="admin-panel">
    <AdminPanelHeader />

    <AdminSystemPanel
      v-model:local-system-config="localSystemConfig"
      v-model:local-wx-config="localWxConfig"
      :default-system-config="defaultSystemConfig"
      :platform-options="platformOptions"
      :os-options="osOptions"
      :system-config-saving="systemConfigSaving"
      :wx-config-saving="wxConfigSaving"
      @reset-system="openResetSystemConfirm"
      @save-system="openSaveSystemConfirm"
      @reset-wx="openResetWxConfigConfirm"
      @save-wx="openSaveWxConfigConfirm"
    />

    <AdminSystemConfigConfirmModals
      v-model:show-reset-system-confirm="showResetSystemConfirm"
      v-model:show-save-system-confirm="showSaveSystemConfirm"
      v-model:show-reset-wx-config-confirm="showResetWxConfigConfirm"
      v-model:show-save-wx-config-confirm="showSaveWxConfigConfirm"
      :system-config-saving="systemConfigSaving"
      :wx-config-saving="wxConfigSaving"
      @reset-system="handleResetSystemConfig"
      @save-system="handleSaveSystemConfig"
      @reset-wx="handleResetWxConfig"
      @save-wx="handleSaveWxConfig"
    />

    <AdminAlertModal
      v-model:show="modalVisible"
      :config="modalConfig"
    />
  </div>
</template>

<style scoped lang="postcss">
</style>
