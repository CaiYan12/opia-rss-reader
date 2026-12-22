import { describe, expect, it } from 'vitest'
import { issueDateKey, issueDates } from '../../src/renderer/juya/issueCalendar'
import { makeArticle } from './helpers/opiaStub'

function issue(overrides: Parameters<typeof makeArticle>[0]): ReturnType<typeof makeArticle> {
  return makeArticle({ sourceId: 'juya-daily', ...overrides })
}

describe('期号日期索引', () => {
  it('同日按发布时间取最新一期，使用主进程倒序缓存中的首条记录', () => {
    const newest = issue({
      guid: 'newest', pubDate: '2026-08-28T08:00:00Z',
      link: 'https://daily.juya.uk/issues/2026-08-28/late/',
      title: 'AI 早报 2026-08-28'
    })
    const entries = [
      newest,
      { ...newest, guid: 'tied' },
      issue({ guid: 'older', pubDate: '2026-08-28T07:00:00Z', link: 'https://daily.juya.uk/issues/2026-08-28/early/' })
    ]
    expect(issueDates(entries).get('2026-08-28')?.guid).toBe('newest')
  })

  it('链接日期优先于标题，并拒绝非法日期与异源文章', () => {
    expect(issueDateKey(issue({
      link: 'https://daily.juya.uk/issues/2026-02-28/',
      title: '2026-02-27'
    }))).toBe('2026-02-28')
    expect(issueDateKey(issue({
      link: 'https://daily.juya.uk/issues/2026-02-30/',
      title: '2026-02-27'
    }))).toBe('2026-02-27')
    expect(issueDateKey(issue({
      link: 'https://daily.juya.uk/issues/2027-02-29/',
      title: '没有日期'
    }))).toBeNull()

    const index = issueDates([
      issue({ guid: 'foreign', sourceId: 'src-other', link: 'https://daily.juya.uk/issues/2026-03-01/' }),
      issue({ guid: 'valid', link: 'https://daily.juya.uk/issues/2026-03-01/' })
    ])
    expect([...index.keys()]).toEqual(['2026-03-01'])
    expect(index.get('2026-03-01')?.guid).toBe('valid')
  })

  it('已打开且已移出缓存的当前期号保留当前日期，但不保留为可打开目标', () => {
    const current = issue({
      guid: 'open-only',
      link: 'https://daily.juya.uk/issues/2026-08-28/open-only/',
      title: 'No date in title'
    })
    const index = issueDates([issue({ guid: 'cached', link: 'https://daily.juya.uk/issues/2026-08-27/' })])
    const currentDate = issueDateKey(current)
    expect(currentDate).toBe('2026-08-28')
    expect(index.has(currentDate!)).toBe(false)
  })
})
