import type { Theme } from '@/utils/theme'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import api from '@/api'
import { applyThemeToDocument, DEFAULT_THEME, isTheme, normalizeTheme, pairedTheme, readSavedTheme, saveTheme, THEMES } from '@/utils/theme'

export type { Theme } from '@/utils/theme'

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  const restoredTheme = readSavedTheme()
  const currentTheme = ref<Theme>(restoredTheme || DEFAULT_THEME)
  let themeRevision = 0
  let themeRequest = 0
  let hasLocalChoice = restoredTheme !== null
  let lastLight: Theme = THEMES[currentTheme.value].isDark ? pairedTheme(currentTheme.value) : currentTheme.value
  let lastDark: Theme = THEMES[currentTheme.value].isDark ? currentTheme.value : pairedTheme(currentTheme.value)
  const showThemePanel = ref(false)

  const themes = THEMES

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  async function fetchTheme() {
    if (hasLocalChoice)
      return
    const revision = themeRevision
    const request = ++themeRequest
    try {
      const res = await api.get('/api/settings')
      const theme = res.data?.data?.ui?.theme
      if (res.data?.ok && isTheme(theme) && revision === themeRevision && request === themeRequest)
        applyTheme(theme)
    }
    catch {
      // A missing account setting never overrides the local/default palette.
    }
  }

  function syncTheme(theme: Theme) {
    applyThemeToDocument(theme)
    saveTheme(theme)
    if (THEMES[theme].isDark)
      lastDark = theme
    else
      lastLight = theme
  }

  function applyTheme(value: Theme) {
    themeRevision += 1
    hasLocalChoice = true
    const theme = normalizeTheme(value)
    currentTheme.value = theme
    syncTheme(theme)
  }

  function toggleThemePanel() {
    showThemePanel.value = !showThemePanel.value
  }

  function toggleDark() {
    applyTheme(THEMES[currentTheme.value].isDark ? lastLight : lastDark)
  }

  const isDark = computed(() => themes[currentTheme.value]?.isDark ?? false)

  watch(currentTheme, (val) => {
    themeRevision += 1
    hasLocalChoice = true
    const theme = normalizeTheme(val)
    if (theme !== val)
      currentTheme.value = theme
    syncTheme(theme)
  })

  applyThemeToDocument(currentTheme.value)

  return {
    sidebarOpen,
    isDark,
    currentTheme,
    showThemePanel,
    themes,
    applyTheme,
    toggleThemePanel,
    toggleDark,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    fetchTheme,
  }
})
