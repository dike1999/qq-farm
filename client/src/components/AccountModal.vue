<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import QqLoginPanel from '@/components/QqLoginPanel.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { useWxLoginStore } from '@/stores/wx-login'

const props = defineProps<{
  show: boolean
  editData?: any
  initialTab?: string
}>()

const emit = defineEmits(['close', 'saved', 'wxPending'])

const QR_AUTO_REFRESH_MS = 110_000

const wxLoginStore = useWxLoginStore()
const toast = useToastStore()

const activeTab = ref<'wx' | 'qq'>(props.initialTab === 'qq' ? 'qq' : 'wx')
const loading = ref(false)
const wxChecking = ref(false)
const wxAccountName = ref('')
const errorMessage = ref('')
const wxFinishing = computed(() => activeTab.value === 'wx' && wxChecking.value && !!wxLoginStore.wxid)
watch(wxFinishing, value => emit('wxPending', value), { flush: 'sync' })

let modalGeneration = 0
let ownsWxSession = false
let confirmedWxLogin: null | { result: { wxid: string, nickname?: string, avatar?: string }, sessionId: string, target: { id: any, name: string } | null, generation: number } = null

function resetWxSession() {
  confirmedWxLogin = null
  if (ownsWxSession)
    wxLoginStore.resetState()
  ownsWxSession = false
}

interface QqCodeContext { target: string | null }
let qqCodeContext: QqCodeContext | null = null

function qqTarget() {
  return props.editData ? String(props.editData.id) : null
}

function invalidateQqCode() {
  if (!qqCodeContext)
    return
  qqCodeContext = null
  modalGeneration++
  loading.value = false
  errorMessage.value = '扫码会话或目标账号已变化，请重新获取 QQ 登录码'
}

function currentQqCode(context: QqCodeContext) {
  if (qqCodeContext !== context)
    return false
  if (context.target === qqTarget() && props.editData?.platform !== 'wx')
    return true
  invalidateQqCode()
  return false
}

function checkQqSession() {
  if (qqCodeContext)
    currentQqCode(qqCodeContext)
}

async function acceptQqCode(value: { code: string, nickname: string }) {
  if (!props.show || activeTab.value !== 'qq' || props.editData?.platform === 'wx')
    return
  qqCodeContext = { target: qqTarget() }
  await addAccount({
    ...(props.editData ? { id: props.editData.id } : {}),
    name: props.editData?.name || value.nickname.trim().slice(0, 32) || 'QQ扫码账号',
    code: value.code,
    platform: 'qq',
    loginType: 'qq_qr',
  }, modalGeneration, qqCodeContext)
}

const { pause: stopWxCheck, resume: startWxCheck } = useIntervalFn(async () => {
  if (!props.show || activeTab.value !== 'wx' || wxLoginStore.isLoading || wxChecking.value)
    return
  if (shouldRefreshWxQr()) {
    await loadWxQRCode()
    return
  }
  if (wxLoginStore.status !== 'qr_ready' && wxLoginStore.status !== 'confirming')
    return

  const requestGeneration = modalGeneration
  const sessionId = wxLoginStore.uuid
  const target = props.editData ? { id: props.editData.id, name: props.editData.name } : null
  const isCurrent = () => requestGeneration === modalGeneration && props.show && activeTab.value === 'wx'
    && sessionId === wxLoginStore.uuid && target?.id === props.editData?.id
  wxChecking.value = true
  try {
    const result = await wxLoginStore.checkLogin()
    if (!isCurrent())
      return
    if (result.success && result.wxid) {
      stopWxCheck()
      confirmedWxLogin = { result: { ...result, wxid: result.wxid }, sessionId, target, generation: requestGeneration }
      await completeWxLogin(confirmedWxLogin)
    }
  }
  finally {
    if (requestGeneration === modalGeneration)
      wxChecking.value = false
  }
}, 2000, { immediate: false })

function isCurrentWxLogin(context: NonNullable<typeof confirmedWxLogin>) {
  return context.generation === modalGeneration && props.show && activeTab.value === 'wx'
    && context.sessionId === wxLoginStore.uuid && context.result.wxid === wxLoginStore.wxid
    && context.target?.id === props.editData?.id
}

async function completeWxLogin(context: NonNullable<typeof confirmedWxLogin>) {
  if (!isCurrentWxLogin(context))
    return
  const { result, sessionId, target, generation } = context
  const codeResult = await wxLoginStore.getFarmCode(result.wxid)
  if (!isCurrentWxLogin(context) || !codeResult.success || !codeResult.code)
    return
  const name = wxAccountName.value.trim() || result.nickname || `微信账号${Date.now()}`
  if (!target && wxLoginStore.config.autoAddAccount !== true) {
    resetWxSession()
    errorMessage.value = '当前未开启自动添加账号，请在系统设置中开启后重新扫码'
    return
  }
  await addAccount({
    id: target?.id,
    name: target ? (target.name || name) : name,
    code: codeResult.code,
    platform: 'wx',
    loginType: 'wx_qr',
    wxid: result.wxid,
    avatar: result.avatar,
    wxSessionId: sessionId,
  }, generation, null, context)
}

async function retryWxCode() {
  const context = confirmedWxLogin
  if (!context || !isCurrentWxLogin(context) || wxChecking.value || !wxLoginStore.canRetryFarmCode())
    return
  wxChecking.value = true
  try {
    await completeWxLogin(context)
  }
  finally {
    if (context.generation === modalGeneration)
      wxChecking.value = false
  }
}

function shouldRefreshWxQr() {
  return !!wxLoginStore.qrCreatedAt
    && (wxLoginStore.status === 'qr_ready' || wxLoginStore.status === 'confirming')
    && Date.now() - wxLoginStore.qrCreatedAt > QR_AUTO_REFRESH_MS
}

async function loadWxQRCode() {
  if (!props.show || activeTab.value !== 'wx' || wxLoginStore.isLoading || wxFinishing.value)
    return
  errorMessage.value = ''
  const requestGeneration = ++modalGeneration
  wxChecking.value = false
  stopWxCheck()
  resetWxSession()
  ownsWxSession = true
  const success = await wxLoginStore.getQRCode()
  if (success && requestGeneration === modalGeneration && props.show && activeTab.value === 'wx')
    startWxCheck()
}

async function addAccount(
  data: any,
  requestGeneration = modalGeneration,
  qqContext: QqCodeContext | null = null,
  wxContext: typeof confirmedWxLogin = null,
) {
  const current = () => requestGeneration === modalGeneration && props.show
    && (!qqContext || currentQqCode(qqContext)) && (!wxContext || isCurrentWxLogin(wxContext))
  if (!current() || loading.value)
    return
  loading.value = true
  errorMessage.value = ''
  try {
    const config = qqContext || wxContext
      ? {
          ...(wxContext ? { timeout: 120_000 } : {}),
          errorFeedback: 'consumer' as const,
          transformRequest: [(body: any, headers: any) => {
            if (!current())
              throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' })
            headers['Content-Type'] = 'application/json'
            return JSON.stringify(body)
          }],
        }
      : undefined
    const res = await api.post('/api/accounts', data, config)
    if (!current())
      return
    if (res.data.ok) {
      if (wxContext) {
        const startup = res.data.startup
        const target = wxContext.target
        if (startup?.state === 'superseded') {
          resetWxSession()
          errorMessage.value = '本次扫码已被新的账号操作取代，请查看当前账号状态。'
          return
        }
        if (startup?.state === 'held_offline') {
          toast.info('微信授权已更新，账号继续保持不登录。')
        }
        else if (startup?.state === 'submitted' || (target && !startup?.state && startup?.queued === true)) {
          toast.info('微信授权已保存，已提交登录，请等待账号上线。', 5000)
        }
        else if (!target && startup?.statusCheckRequired === true) {
          toast.info('微信授权已保存，启动结果暂未确认。请返回概览查看账号状态。', 5000)
        }
        else if (target || startup?.state === 'not_started') {
          const message = startup?.recoveryQueued
            ? '微信授权已保存，登录尚未提交，系统已安排重试。'
            : startup?.retryAvailable
              ? '微信授权已保存，登录尚未提交。请打开「微信重新扫码」，选择该账号并重试登录农场。'
              : '微信授权已保存，但登录尚未提交。请返回概览查看账号状态。'
          if (target && !startup?.recoveryQueued) {
            resetWxSession()
            errorMessage.value = message
            return
          }
          toast.info(message, 5000)
        }
        else {
          toast.info('微信账号已保存，请返回概览查看登录状态。', 5000)
        }
        const createdId = typeof startup?.accountId === 'string' && startup.accountId
          ? startup.accountId
          : undefined
        emit('saved', target?.id ?? createdId)
        close()
        return
      }
      const savedList = res.data.data && Array.isArray(res.data.data.accounts)
        ? res.data.data.accounts
        : []
      emit('saved', data.id || (savedList.at(-1) || {}).id)
      close()
    }
    else {
      errorMessage.value = `保存失败: ${res.data.error}`
    }
  }
  catch (e: any) {
    if (current())
      errorMessage.value = `保存失败: ${e.response?.data?.error || e.message}`
  }
  finally {
    if (requestGeneration === modalGeneration)
      loading.value = false
  }
}

const wxQrImageSrc = computed(() => {
  const qr = wxLoginStore.qrCode
  if (!qr || wxLoginStore.waitingForPhone || wxLoginStore.wxid)
    return ''
  if (qr.startsWith('data:') || qr.startsWith('http'))
    return qr
  return `data:image/png;base64,${qr}`
})

function close() {
  qqCodeContext = null
  modalGeneration++
  wxChecking.value = false
  stopWxCheck()
  resetWxSession()
  emit('close')
}

watch(() => props.show, (newVal) => {
  qqCodeContext = null
  modalGeneration++
  wxChecking.value = false
  loading.value = false
  if (newVal) {
    activeTab.value = props.initialTab === 'qq' ? 'qq' : 'wx'
    if (activeTab.value === 'qq' && props.editData?.platform === 'wx')
      activeTab.value = 'wx'
    errorMessage.value = ''
    wxAccountName.value = props.editData?.name || ''
  }
  else {
    stopWxCheck()
    resetWxSession()
  }
}, { immediate: true })

watch([() => props.show, activeTab], ([show, tab]) => {
  if (qqCodeContext && (!show || tab !== 'qq'))
    qqCodeContext = null
  modalGeneration++
  wxChecking.value = false
  loading.value = false
  stopWxCheck()
  resetWxSession()
  if (show && tab === 'wx')
    void loadWxQRCode()
}, { immediate: true })

watch([() => props.editData?.id, () => props.editData?.platform], () => {
  checkQqSession()
  if (props.show && activeTab.value === 'wx')
    close()
}, { flush: 'sync' })

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
    window.addEventListener('storage', checkQqSession)
})

onUnmounted(() => {
  qqCodeContext = null
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function')
    window.removeEventListener('storage', checkQqSession)
  modalGeneration++
  stopWxCheck()
  resetWxSession()
})
</script>

<template>
  <div v-if="show && wxFinishing" role="status" class="pointer-events-none fixed inset-x-0 top-4 z-[9999] flex justify-center px-3">
    <div class="flex items-center gap-2 rounded-lg px-4 py-3 text-sm shadow-lg" :style="{ background: 'var(--theme-bg)', color: 'var(--theme-text)' }">
      <span aria-hidden="true" class="i-svg-spinners-90-ring-with-bg shrink-0 text-lg" :style="{ color: 'var(--theme-primary)' }" />
      {{ loading ? '正在保存微信授权并提交登录…' : '微信已确认，正在获取农场登录码…' }}
    </div>
  </div>
  <div v-else-if="show" class="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50">
    <div class="max-h-[90vh] max-w-md w-full overflow-hidden rounded-lg shadow-xl" :style="{ background: 'var(--theme-bg)' }">
      <div class="flex items-center justify-between border-b p-4" :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 10%, transparent)' }">
        <h3 class="text-lg font-semibold" :style="{ color: 'var(--theme-text)' }">
          {{ editData ? '编辑账号' : '添加账号' }}
        </h3>
        <BaseButton variant="ghost" class="!p-1" @click="close">
          <div class="i-carbon-close text-xl" :style="{ color: 'var(--theme-text)' }" />
        </BaseButton>
      </div>

      <div class="max-h-[calc(90vh-80px)] overflow-y-auto p-4">
        <div v-if="errorMessage" class="mb-4 rounded p-3 text-sm" :style="{ background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444' }">
          {{ errorMessage }}
        </div>

        <div class="mb-4 flex border-b" :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 10%, transparent)' }">
          <button
            v-if="!editData || editData.platform !== 'wx'"
            class="min-h-11 flex-1 py-2 text-center text-sm font-medium transition-colors"
            :class="activeTab === 'qq' ? 'border-b-2' : 'opacity-60'"
            :style="{ color: activeTab === 'qq' ? 'var(--theme-primary)' : 'var(--theme-text)', borderColor: 'var(--theme-primary)' }"
            @click="activeTab = 'qq'"
          >
            QQ扫码
          </button>
          <button
            class="min-h-11 flex-1 py-2 text-center text-sm font-medium transition-colors"
            :class="activeTab === 'wx' ? 'border-b-2' : 'opacity-60'"
            :style="{ color: activeTab === 'wx' ? 'var(--theme-primary)' : 'var(--theme-text)', borderColor: 'var(--theme-primary)' }"
            @click="activeTab = 'wx'"
          >
            微信扫码
          </button>
        </div>

        <QqLoginPanel v-if="show && activeTab === 'qq' && (!editData || editData.platform !== 'wx')" :key="editData?.id || 'new'" @ready="acceptQqCode" />

        <div v-if="activeTab === 'wx'" class="space-y-4">
          <BaseInput
            v-model="wxAccountName"
            label="账号备注（可选）"
            placeholder="留空则使用微信昵称"
          />

          <div class="flex flex-col items-center justify-center py-4 space-y-4">
            <div
              v-if="wxQrImageSrc"
              class="border rounded-lg p-2"
              :style="{ borderColor: 'color-mix(in srgb, var(--theme-text) 20%, transparent)', background: '#fff' }"
            >
              <img :src="wxQrImageSrc" alt="微信登录二维码" class="h-48 w-48">
            </div>
            <div
              v-else-if="!wxLoginStore.waitingForPhone && !wxLoginStore.wxid && !errorMessage && !wxLoginStore.errorMessage"
              class="h-48 w-48 flex cursor-pointer items-center justify-center rounded-lg transition-opacity hover:opacity-80"
              :style="{ background: 'color-mix(in srgb, var(--theme-bg) 90%, var(--theme-text))' }"
              role="button"
              tabindex="0"
              @click="loadWxQRCode"
              @keydown.enter.prevent="loadWxQRCode"
              @keydown.space.prevent="loadWxQRCode"
            >
              <div v-if="wxLoginStore.isLoading" class="i-svg-spinners-90-ring-with-bg text-3xl" :style="{ color: 'var(--theme-primary)' }" />
              <span v-else class="text-sm" :style="{ color: 'var(--theme-text)' }">点击获取二维码</span>
            </div>

            <p v-if="wxLoginStore.statusMessage" role="status" class="text-center text-sm" :style="{ color: 'var(--theme-text)' }">
              {{ wxLoginStore.statusMessage }}
            </p>

            <p v-if="wxLoginStore.errorMessage" class="text-center text-sm text-red-600">
              {{ wxLoginStore.errorMessage }}
            </p>

            <BaseButton v-if="wxLoginStore.canRetryFarmCode()" variant="primary" size="sm" :disabled="wxChecking" @click="retryWxCode">
              重试获取 Code
            </BaseButton>
            <BaseButton variant="secondary" size="sm" :loading="wxLoginStore.isLoading" @click="loadWxQRCode">
              {{ wxLoginStore.uuid ? '刷新二维码' : '获取二维码' }}
            </BaseButton>
          </div>

          <div v-if="wxQrImageSrc" class="text-center text-xs opacity-60" :style="{ color: 'var(--theme-text)' }">
            {{ editData ? '确认扫码后自动保存授权并提交登录。设为不登录的账号将保持原设置。' : wxLoginStore.config.autoAddAccount ? '确认后自动添加微信账号。' : '当前未开启自动添加账号，确认后将提示开启。' }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
