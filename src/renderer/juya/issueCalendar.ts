import { JUYA_SOURCE_ID, type Article } from '../../shared/types'

function dateKey(year: number, month: number, day: number): string {
  return [String(year), String(month + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-')
}

export function localDateKey(date: Date): string {
  return dateKey(date.getFullYear(), date.getMonth(), date.getDate())
}

export function issueDateKey(article: Article): string | null {
  for (const text of [article.link, article.title]) {
    const match = /(?:^|\D)([1-9]\d{3})-(\d{2})-(\d{2})(?!\d)/.exec(text)
    if (!match) continue
    const year = Number(match[1])
    const month = Number(match[2]) - 1
    const day = Number(match[3])
    const date = new Date(Date.UTC(year, month, day))
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day) {
      return dateKey(year, month, day)
    }
  }
  return null
}

/** 同一日期只提供发布时间最新的缓存期号。缓存被刷新打乱时也不取错。 */
export function issueDates(articles: Article[], newestFirst = false): Map<string, Article> {
  const dates = new Map<string, Article>()
  for (const article of articles) {
    if (article.sourceId !== JUYA_SOURCE_ID) continue
    const key = issueDateKey(article)
    if (!key) continue
    const published = new Date(article.pubDate).getTime()
    const existing = dates.get(key)
    if (existing && (!newestFirst || !Number.isFinite(published) ||
      new Date(existing.pubDate).getTime() >= published)) continue
    dates.set(key, article)
  }
  return dates
}

export function monthOfDate(key: string): number {
  return Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1
}

export function calendarMonth(requested: number, todayMonth: number, issues: Map<string, Article>, sundayFirst: boolean) {
  let first = todayMonth
  let last = todayMonth
  for (const key of issues.keys()) {
    const month = monthOfDate(key)
    first = Math.min(month, first)
    last = Math.max(month, last)
  }

  const month = Math.min(Math.max(requested, first), last)
  const year = Math.floor(month / 12)
  const monthIndex = month % 12
  const weekdays = ['一', '二', '三', '四', '五', '六']
  const weekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay()
  const start = sundayFirst ? weekday : (weekday + 6) % 7
  const length = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const days = Array.from({ length }, (_, index) => dateKey(year, monthIndex, index + 1))
  return {
    month,
    first,
    last,
    year,
    monthNumber: monthIndex + 1,
    label: `${year}年${monthIndex + 1}月`,
    headings: sundayFirst ? ['日', ...weekdays] : [...weekdays, '日'],
    days,
    startColumn: start + 1,
    canPrev: month > first,
    canNext: month < last
  }
}
