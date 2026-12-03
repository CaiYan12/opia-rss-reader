import { create } from 'zustand'
import type {
  Article,
  FeedSource,
  HistoryEntry,
  JuyaStyleId,
  SavedSession,
  Settings,
  ThemeTokens
} from '../../shared/types'
import { JUYA_SOURCE_ID } from '../../shared/types'
import { applyTheme } from '../theme/applyTheme'
import { resolveThemeScheme, type ThemeScheme } from '../../shared/theme'
import { useToastStore } from './useToastStore'
import { canOpenTab, MAX_TABS, reorderTab, TAB_LIMIT_MSG, truncateSavedSession } from './tabOps'

export type Tab =
  | { id: string; kind: 'home'; homePage: 'feed' | 'blank' }
  | { id: string; kind: 'reader'; article: Article }
  | { id: string; kind: 'browser'; url: string; title?: string }
  | { id: string; kind: 'settings' }

let tabSeq = 0
let zoomRequest = 0
let savedZoom = { request: 0, value: 1 }
function nextTabId(): string {
  tabSeq += 1
  return `tab-${tabSeq}`
}

interface AppState {
  ready: boolean
  settings: Settings | null
  sources: FeedSource[]
  articles: Record<string, Article[]>
  history: Record<string, HistoryEntry>
  themes: ThemeTokens[]
  activeSourceId: string | null
  tabs: Tab[]
  activeTabId: string
  mini: boolean
  refreshing: boolean
  systemDark: boolean

  init(): Promise<void>
  refresh(sourceId?: string): Promise<void>
  setActiveSource(id: string): void
  openArticle(article: Article): Promise<void>
  toggleFavorite(guid: string): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  setThemeMode(mode: Settings['themeMode']): Promise<void>
  setThemeForScheme(scheme: ThemeScheme, id: string): Promise<void>
  /** 橘鸦定制阅读风格选择（亮/暗各一，'off' = 关闭回退通用阅读页）；即时生效（纯渲染层样式，无全局主题注入） */
  setJuyaStyle(scheme: ThemeScheme, id: JuyaStyleId): Promise<void>
  /** 内容区缩放（0.5–2，步进 0.05），持久化到 settings.uiZoom */
  setZoom(z: number): void
  toggleMini(): Promise<void>
  reloadSources(): Promise<void>
  reloadThemes(): Promise<ThemeTokens[]>
  /** 按 externalLinkBehavior 设置打开外链：system=系统浏览器，builtin=新开内置浏览器标签 */
  openExternalSmart(url: string): Promise<void>
  /** Mini 模式「查看更多」：标记已读、退出 Mini 并在正常模式新开阅读标签（不开外链）；
   *  标签满上限时提示并留在 Mini */
  openFromMini(article: Article): Promise<void>
  /** 新开主页标签（内容按 homeContent 设置；feed 时选中默认订阅）并激活 */
  openHomeTab(): void
  /** 新开阅读标签并激活 */
  openReaderTab(article: Article): void
  openReaderIssue(tabId: string, article: Article): boolean
  markArticleRead(guid: string): Promise<void>
  /** 新开内置浏览器标签并激活 */
  openBrowserTab(url: string): void
  /** 新开设置标签并激活 */
  openSettingsTab(): void
  /** 关闭标签；关的是激活标签则激活右侧邻标签（无右取左）；关掉最后一个标签退出程序 */
  closeTab(id: string): void
  activateTab(id: string): void
  /** 拖动排序：把 dragId 标签移到 targetId 标签之前/之后；不改变 activeTabId（拖动态局部顺序由 TabStrip 维护，释放时一次提交） */
  moveTab(dragId: string, targetId: string, placement: 'before' | 'after'): void
  /** 更新浏览器标签标题（webview page-title-updated 同步用） */
  setTabTitle(id: string, title: string): void
  /** 空页面引导页提交：该主页标签切换到订阅视图并选中指定源 */
  setHomeTabSource(tabId: string, sourceId: string): void
}

function effectiveScheme(settings: Settings, systemDark: boolean): ThemeScheme {
  if (settings.themeMode === 'system') return systemDark ? 'dark' : 'light'
  return settings.themeMode
}

function themeForScheme(
  themes: ThemeTokens[],
  settings: Settings,
  scheme: ThemeScheme
): ThemeTokens | null {
  const selectedId = scheme === 'light' ? settings.lightThemeId : settings.darkThemeId
  const fallbackId = scheme === 'light' ? 'windows-light' : 'windows-dark'
  return (
    themes.find((theme) => theme.id === selectedId && resolveThemeScheme(theme) === scheme) ??
    themes.find((theme) => theme.id === fallbackId && resolveThemeScheme(theme) === scheme) ??
    null
  )
}

function applyConfiguredTheme(themes: ThemeTokens[], settings: Settings, systemDark: boolean): void {
  const theme = themeForScheme(themes, settings, effectiveScheme(settings, systemDark))
  if (theme) applyTheme(theme)
}

function serializeSession(tabs: Tab[], activeTabId: string): SavedSession {
  const idx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTabId)
  )
  return {
    tabs: tabs.map((t): SavedSession['tabs'][number] => {
      if (t.kind === 'home') return { kind: 'home', homePage: t.homePage }
      if (t.kind === 'reader') return { kind: 'reader', guid: t.article.guid }
      if (t.kind === 'browser') return { kind: 'browser', url: t.url, title: t.title }
      return { kind: 'settings' }
    }),
    activeTabIndex: idx
  }
}

/** 从持久化会话恢复标签：reader 按 guid 从全量文章缓存解析，解析不到则跳过 */
function restoreSession(saved: SavedSession, allArticles: Article[]): { tabs: Tab[]; activeTabId: string } | null {
  const byGuid = new Map(allArticles.map((a) => [a.guid, a]))
  const tabs: Tab[] = []
  for (const st of saved.tabs) {
    if (st.kind === 'home') {
      tabs.push({ id: nextTabId(), kind: 'home', homePage: st.homePage })
    } else if (st.kind === 'reader') {
      const article = byGuid.get(st.guid)
      if (article) tabs.push({ id: nextTabId(), kind: 'reader', article })
    } else if (st.kind === 'browser') {
      tabs.push({ id: nextTabId(), kind: 'browser', url: st.url, title: st.title })
    } else {
      tabs.push({ id: nextTabId(), kind: 'settings' })
    }
  }
  if (tabs.length === 0) return null
  const idx = Math.min(Math.max(saved.activeTabIndex, 0), tabs.length - 1)
  return { tabs, activeTabId: tabs[idx].id }
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  settings: null,
  sources: [],
  articles: {},
  history: {},
  themes: [],
  activeSourceId: null,
  tabs: [],
  activeTabId: '',
  mini: false,
  refreshing: false,
  systemDark: false,

  async init() {
    const [settings, sources, history, themes, systemDark] = await Promise.all([
      window.opia.settingsGet(),
      window.opia.feedSources(),
      window.opia.historyGet(),
      window.opia.themeList(),
      window.opia.themeSystemGet()
    ])
    savedZoom = { request: zoomRequest, value: settings.uiZoom }
    applyConfiguredTheme(themes, settings, systemDark)

    const enabled = sources.filter((s) => s.enabled)
    const articleEntries = await Promise.all(
      enabled.map(async (s) => [s.id, await window.opia.feedList(s.id)] as const)
    )

    // 初始选中源：默认订阅（被禁用时回退第一个启用源）
    const defaultSource = sources.find((s) => s.isDefault)
    const initialSourceId =
      defaultSource && defaultSource.enabled ? defaultSource.id : enabled[0]?.id ?? null

    // 按启动设置建立初始标签
    let tabs: Tab[] = []
    let activeTabId = ''
    if (settings.startupOpen === 'lastSession') {
      const saved = await window.opia.sessionGet()
      const allArticles = await window.opia.feedList()
      // 恢复前先按上限截断（旧会话超过 MAX_TABS 时静默丢弃超出部分，保证 tabs ≤ 上限不变量）
      const restored = saved ? restoreSession(truncateSavedSession(saved, MAX_TABS), allArticles) : null
      if (restored) {
        tabs = restored.tabs
        activeTabId = restored.activeTabId
      }
    }
    if (tabs.length === 0) {
      const hasDefault = sources.some((s) => s.isDefault)
      const homePage =
        settings.startupOpen === 'blank' || settings.homeContent === 'blank' || !hasDefault
          ? 'blank'
          : 'feed'
      tabs = [{ id: nextTabId(), kind: 'home', homePage }]
      activeTabId = tabs[0].id
    }

    set({
      ready: true,
      settings,
      sources,
      history,
      themes,
      articles: Object.fromEntries(articleEntries),
      activeSourceId: initialSourceId,
      tabs,
      activeTabId,
      systemDark
    })

    // 后台刷新一次
    void get().refresh()

    window.opia.onFeedUpdated(({ sourceId }) => {
      void window.opia.feedList(sourceId).then((list) => {
        set((st) => ({ articles: { ...st.articles, [sourceId]: list } }))
      })
    })

    window.opia.onThemeSystemChanged((dark) => {
      set({ systemDark: dark })
      const state = get()
      if (state.settings?.themeMode === 'system') {
        applyConfiguredTheme(state.themes, state.settings, dark)
      }
    })
  },

  async refresh(sourceId) {
    set({ refreshing: true })
    try {
      await window.opia.feedRefresh(sourceId)
      const sources = get().sources.filter((s) => s.enabled)
      const targets = sourceId ? sources.filter((s) => s.id === sourceId) : sources
      const entries = await Promise.all(
        targets.map(async (s) => [s.id, await window.opia.feedList(s.id)] as const)
      )
      set((st) => ({ articles: { ...st.articles, ...Object.fromEntries(entries) } }))
    } finally {
      set({ refreshing: false })
    }
  },

  setActiveSource(id) {
    set({ activeSourceId: id })
  },

  async openArticle(article) {
    const behavior = get().settings?.clickBehavior ?? 'reader'
    if (behavior === 'browser') {
      await window.opia.openExternal(article.link)
    } else {
      get().openReaderTab(article)
    }
    await get().markArticleRead(article.guid)
  },

  async markArticleRead(guid) {
    await window.opia.historyMarkRead(guid)
    set((st) => ({
      history: {
        ...st.history,
        [guid]: {
          guid,
          read: true,
          favorite: st.history[guid]?.favorite ?? false,
          readAt: new Date().toISOString()
        }
      }
    }))
  },

  async toggleFavorite(guid) {
    const fav = await window.opia.historyToggleFavorite(guid)
    set((st) => ({
      history: {
        ...st.history,
        [guid]: {
          guid,
          read: st.history[guid]?.read ?? false,
          readAt: st.history[guid]?.readAt ?? null,
          favorite: fav
        }
      }
    }))
  },

  async updateSettings(patch) {
    const next = await window.opia.settingsSet(patch)
    // 只接收本次写入的字段，较早的响应不能覆盖后来在控件上看到的缩放值。
    const saved = Object.fromEntries(
      (Object.keys(patch) as Array<keyof Settings>).map((key) => [key, next[key]])
    )
    set((state) => ({ settings: { ...(state.settings ?? next), ...saved } }))
  },

  async setThemeMode(mode) {
    await get().updateSettings({ themeMode: mode })
    const { themes, settings, systemDark } = get()
    if (settings) applyConfiguredTheme(themes, settings, systemDark)
  },

  async setThemeForScheme(scheme, id) {
    const theme = get().themes.find((item) => item.id === id) ?? (await window.opia.themeGet(id))
    if (!theme || resolveThemeScheme(theme) !== scheme) return
    const patch = scheme === 'light' ? { lightThemeId: id } : { darkThemeId: id }
    await get().updateSettings(patch)
    const { settings, systemDark } = get()
    if (settings && effectiveScheme(settings, systemDark) === scheme) applyTheme(theme)
  },

  async setJuyaStyle(scheme, id) {
    const patch =
      scheme === 'light' ? { juyaLightStyleId: id } : { juyaDarkStyleId: id }
    await get().updateSettings(patch)
  },

  setZoom(z) {
    const next = Math.min(2, Math.max(0.5, Math.round(z * 100) / 100))
    const { settings } = get()
    if (!settings || next === settings.uiZoom) return
    const request = ++zoomRequest
    set({ settings: { ...settings, uiZoom: next } })
    void window.opia.settingsSet({ uiZoom: next }).then(({ uiZoom }) => {
      if (request > savedZoom.request) savedZoom = { request, value: uiZoom }
    }).catch(async () => {
      if (request !== zoomRequest) return
      const persisted = await window.opia.settingsGet().catch(() => null)
      if (request !== zoomRequest) return
      const uiZoom = persisted?.uiZoom ?? savedZoom.value
      savedZoom = { request, value: uiZoom }
      set((state) => state.settings ? { settings: { ...state.settings, uiZoom } } : state)
    })
  },

  async toggleMini() {
    const mini = await window.opia.toggleMini()
    set({ mini })
  },

  async reloadSources() {
    const sources = await window.opia.feedSources()
    set({ sources })
    const enabled = sources.filter((s) => s.enabled)
    if (!enabled.some((s) => s.id === get().activeSourceId)) {
      set({ activeSourceId: enabled[0]?.id ?? null })
    }
  },

  async reloadThemes() {
    const themes = await window.opia.themeList()
    set({ themes })
    return themes
  },

  async openExternalSmart(url) {
    const behavior = get().settings?.externalLinkBehavior ?? 'system'
    if (behavior === 'builtin') {
      if (!canOpenTab(get().tabs)) {
        useToastStore.getState().show(TAB_LIMIT_MSG)
        return
      }
      if (get().mini) {
        const mini = await window.opia.toggleMini()
        set({ mini })
      }
      get().openBrowserTab(url)
    } else {
      await window.opia.openExternal(url)
    }
  },

  async openFromMini(article) {
    await get().markArticleRead(article.guid)
    // 查看更多 = 回正常模式读全文（阅读标签），不开外链；
    // 上限守卫在 openReaderTab 内：满员弹提示且不切标签，此时不退出 Mini
    get().openReaderTab(article)
    const active = get().tabs.find((t) => t.id === get().activeTabId)
    if (active?.kind === 'reader' && get().mini) {
      const mini = await window.opia.toggleMini()
      set({ mini })
    }
  },

  openHomeTab() {
    // 统一上限守卫：所有创建入口共享，超限拒绝创建并提示（保持当前标签与会话不变）
    if (!canOpenTab(get().tabs)) {
      useToastStore.getState().show(TAB_LIMIT_MSG)
      return
    }
    // 主页内容：设置 blank 或当前无默认订阅 → 空页面；否则默认订阅视图
    const hasDefault = get().sources.some((s) => s.isDefault)
    const homePage =
      get().settings?.homeContent === 'blank' || !hasDefault ? 'blank' : 'feed'
    const patch: Partial<AppState> = {}
    if (homePage === 'feed') {
      const sources = get().sources
      const def = sources.find((s) => s.isDefault && s.enabled) ?? sources.find((s) => s.enabled)
      if (def) patch.activeSourceId = def.id
    }
    const tab: Tab = { id: nextTabId(), kind: 'home', homePage }
    set((st) => ({ tabs: [...st.tabs, tab], activeTabId: tab.id, ...patch }))
  },

  openReaderTab(article) {
    // 统一上限守卫（所有创建入口共享）
    if (!canOpenTab(get().tabs)) {
      useToastStore.getState().show(TAB_LIMIT_MSG)
      return
    }
    const tab: Tab = { id: nextTabId(), kind: 'reader', article }
    set((st) => ({ tabs: [...st.tabs, tab], activeTabId: tab.id }))
  },

  openReaderIssue(tabId, article) {
    const { tabs, activeTabId } = get()
    const tab = tabs.find((item) => item.id === tabId)
    if (tabId !== activeTabId || tab?.kind !== 'reader' || tab.article.sourceId !== JUYA_SOURCE_ID ||
      article.sourceId !== JUYA_SOURCE_ID || article.guid === tab.article.guid) return false

    set({ tabs: tabs.map((item) => item.id === tabId ? { ...tab, article } : item) })
    void get().markArticleRead(article.guid).catch((error: unknown) => {
      console.error('[reader] 保存已读状态失败', error)
    })
    return true
  },

  openBrowserTab(url) {
    // 统一上限守卫（所有创建入口共享）
    if (!canOpenTab(get().tabs)) {
      useToastStore.getState().show(TAB_LIMIT_MSG)
      return
    }
    const tab: Tab = { id: nextTabId(), kind: 'browser', url }
    set((st) => ({ tabs: [...st.tabs, tab], activeTabId: tab.id }))
  },

  openSettingsTab() {
    // 设置页单例复用：已存在设置标签则激活已有、不新开、不占上限额度
    const existing = get().tabs.find((t) => t.kind === 'settings')
    if (existing) {
      get().activateTab(existing.id)
      return
    }
    // 统一上限守卫（所有创建入口共享）
    if (!canOpenTab(get().tabs)) {
      useToastStore.getState().show(TAB_LIMIT_MSG)
      return
    }
    const tab: Tab = { id: nextTabId(), kind: 'settings' }
    set((st) => ({ tabs: [...st.tabs, tab], activeTabId: tab.id }))
  },

  closeTab(id) {
    const { tabs, activeTabId } = get()
    const idx = tabs.findIndex((t) => t.id === id)
    if (idx === -1) return
    const next = tabs.filter((t) => t.id !== id)
    if (next.length === 0) {
      // 关闭最后一个标签 = 退出程序
      void window.opia.windowClose()
      return
    }
    let nextActive = activeTabId
    if (id === activeTabId) {
      nextActive = (next[idx] ?? next[idx - 1]).id
    }
    set({ tabs: next, activeTabId: nextActive })
  },

  activateTab(id) {
    if (get().tabs.some((t) => t.id === id)) set({ activeTabId: id })
  },

  moveTab(dragId, targetId, placement) {
    // 位置不变/无效 ID 时 reorderTab 返回原引用 → 不 set（避免触发会话写盘）
    const next = reorderTab(get().tabs, dragId, targetId, placement)
    if (next === get().tabs) return
    set({ tabs: next })
  },

  setTabTitle(id, title) {
    set((st) => ({
      tabs: st.tabs.map((t) =>
        t.id === id && t.kind === 'browser' && t.title !== title ? { ...t, title } : t
      )
    }))
  },

  setHomeTabSource(tabId, sourceId) {
    set((st) => ({
      tabs: st.tabs.map((t) => (t.id === tabId && t.kind === 'home' ? { ...t, homePage: 'feed' } : t)),
      activeSourceId: sourceId
    }))
  }
}))

// 会话持久化：tabs / activeTabId 变化即保存（低频操作，不做防抖保证退出前落盘）
let lastSessionJson = ''
useAppStore.subscribe((state, prev) => {
  if (state.tabs === prev.tabs && state.activeTabId === prev.activeTabId) return
  const session = serializeSession(state.tabs, state.activeTabId)
  const json = JSON.stringify(session)
  if (json === lastSessionJson) return
  lastSessionJson = json
  void window.opia.sessionSave(session)
})
