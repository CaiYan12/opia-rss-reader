// Original artwork from Wabi.html variant C (SHA-256 6c0ead951e8aa5fc59e9d77ce2a0bad55c58236897667086ac1384913adbf08b).
export const wabiMonthNames = [
  '初雪',
  '寒梅',
  '融雪嫩芽',
  '樱花',
  '鲤鱼鳞纹',
  '梅雨',
  '风铃',
  '涟漪',
  '稻穗',
  '秋月',
  '枫叶枯枝',
  '冬松'
] as const

const MONTH_CUTS = [
  {
    span: 34,
    body: 'M6 9 19 1 24 1 23 34 31 36 30 40 7 40 8 36 15 34 16 10 7 13Z',
    carving: 'M9 9 20 2 23 2 23 6 20 5 18 9 16 7ZM16 14l3-4-1 16Z',
    motif: 'M3 18l4-1 2-4 1 4 4 1-4 1-2 4-1-4ZM28 8l3-3 2 3-3 3Z'
  },
  {
    span: 34,
    body: 'M2 12C4-4 33-3 31 12Q31 21 10 33L32 31 30 40 2 40 3 34Q26 13 21 8Q15 2 11 14ZM6 8l5-4-3 4Z',
    carving: 'M4 36 24 34 9 37ZM23 5l4 6-2 4Z',
    motif: 'M9 23Q3 19 9 17Q8 11 13 15Q17 10 18 16Q24 18 18 21Q18 26 13 23Q8 27 9 23ZM12 19l2 1 1-2Z'
  },
  {
    span: 34,
    body: 'M2 7Q14-1 29 2L29 8 19 17Q32 17 32 28C32 41 11 45 2 37L5 30C14 40 29 24 17 22L9 23 9 19 20 8 4 13Z',
    carving: 'M5 36Q14 40 21 35L17 39 8 39ZM25 21l4 1 1 7Z',
    motif: 'M6 29Q8 22 1 20Q8 19 9 25Q9 19 17 16Q15 23 10 24L9 30Z'
  },
  {
    span: 34,
    body: 'M19 2 27 1 26 24 33 23 32 30 26 30 26 40 18 40 18 30 0 31 1 25ZM18 11 7 24 18 24Z',
    carving: 'M20 8l4-4-3 18ZM4 27l11-2-2 2Z',
    motif: 'M7 17Q1 10 8 8L10 11 13 9Q15 16 7 17ZM26 31Q31 33 32 39L27 37Z'
  },
  {
    span: 34,
    body: 'M4 2 32 1 29 8 11 8 9 16C26 10 35 21 30 32Q22 46 2 38L3 30C19 40 30 19 12 21L3 24Z',
    carving: 'M7 5l17-2-5 2ZM18 22Q23 16 27 23Q24 21 22 25ZM23 28Q28 22 30 27L25 30ZM15 31Q19 25 23 31L19 30 18 33Z',
    motif: 'M13 35Q17 30 21 35L17 39ZM21 11Q24 7 32 9L24 13Z'
  },
  {
    span: 34,
    body: 'M28 1 28 6Q13 8 11 19C23 11 33 19 32 28Q31 41 16 41C-6 40-2 6 28 1ZM10 25C7 40 27 38 23 25Q19 19 10 25Z',
    carving: 'M16 6 9 19 10 12ZM28 21 25 32 26 24ZM8 30l-2 4-1-6Z',
    motif: 'M26 9 20 17 22 11ZM33 6 27 17 28 11ZM18 24l-3 9 5-7Z'
  },
  {
    span: 34,
    body: 'M1 3 33 1 32 7 19 33 18 41 9 39Q15 21 23 8L2 11Z',
    carving: 'M3 6 26 3 18 6ZM14 34l8-15-5 14Z',
    motif: 'M5 18Q6 8 12 13L16 19 4 20ZM9 20l2 1-1 6-3 8-3-2Z'
  },
  {
    span: 34,
    body: 'M10 20C-6 11 5 1 17 1 31 0 37 13 23 20 39 28 31 41 16 41 0 42-5 27 10 20ZM16 17Q29 8 17 6 5 7 16 17ZM16 24Q4 35 16 36 30 35 16 24Z',
    carving: 'M5 14l1-7 2 5ZM27 26l2 4-3 5Z',
    motif: 'M5 12Q12 8 21 12L26 11Q20 15 12 12ZM7 31Q12 27 19 30L26 30Q22 33 15 31Z'
  },
  {
    span: 34,
    body: 'M5 40 4 35Q20 32 21 22C7 30-5 19 3 7Q12-3 25 3C39 10 32 38 5 40ZM11 16Q15 22 22 16C24 2 6 2 11 16Z',
    carving: 'M10 36l9-6-3 4ZM29 12l-4 14 2-16Z',
    motif: 'M21 30Q28 30 32 39L29 34 27 40 25 34 23 38 23 32 18 35Z'
  },
  {
    span: 55,
    body: 'M1 10 11 2 17 1 16 35 21 36 20 40 1 40 2 36 8 34 9 11 2 14ZM36 1C56-1 54 40 36 41 15 43 15 2 36 1ZM36 7C26 8 27 35 36 35 45 35 45 6 36 7Z',
    carving: 'M26 24Q32 20 38 23L49 21 43 25 31 24ZM13 8l-2 21 3-15Z',
    motif: 'M29 18Q29 8 39 10L41 16 38 20Z'
  },
  {
    span: 55,
    body: 'M2 11 16 1 20 2 18 36 23 37 22 40 1 40 1 36 10 34 11 11 2 15ZM26 9 39 2 43 2 42 35 50 36 49 40 27 40 27 36 34 35 35 11 26 14Z',
    carving: 'M12 24l5-11-3 18ZM36 7l5-3-4 20ZM41 31l2-7 7-5Z',
    motif: 'M27 23l-4-6 5 2 3-6 1 8 6-2-5 6 3 3-6-1-4 6 1-6-7-1Z'
  },
  {
    span: 55,
    body: 'M1 11 13 2 18 1 17 35 22 37 21 40 1 40 2 36 9 34 10 11 2 15ZM23 12C24-2 51-4 50 12Q50 19 33 33L52 31 50 40 23 40 24 34C36 22 48 8 38 6Q32 5 31 14Z',
    carving: 'M12 10l4-6-3 23ZM10 28l4-9-2 12ZM44 6l3 5-4 7ZM29 36l16-1-11 3Z',
    motif: 'M42 34 36 29 42 31 41 24 45 30 49 22 48 30 55 25 51 32 54 34 47 34 45 38Z'
  }
] as const satisfies ReadonlyArray<{ span: number; body: string; carving: string; motif: string }>

export function WabiMonth({ month }: { month: number }): JSX.Element {
  const cut = MONTH_CUTS[month - 1]
  if (!cut) throw new RangeError('WabiMonth expects a 1-based month from 1 to 12')
  return (
    <svg className={`month-cut season-${month}`} width={cut.span * 33 / 42} height={33}
      viewBox={`0 0 ${cut.span} 42`} aria-hidden="true" focusable="false">
      <path className="silhouette" fillRule="evenodd" d={cut.body} />
      <path className="carving" fillRule="evenodd" d={cut.carving} />
      <path className="motif" fillRule="evenodd" d={cut.motif} />
    </svg>
  )
}
