import { memo } from 'react'

// C 的两组固定种子让纤维与矿物光在重绘时留在原位。
function randomFor(seed: number) {
  return () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
}
const Ear = memo(function Ear({ mini }: { mini: boolean }) {
  const rand = randomFor(mini ? 113 : 103),
    H = mini ? 32 : 137
  return (
    <svg className="ear" aria-hidden="true" viewBox={`0 0 23 ${H}`}>
      <path
        fill="var(--pulp)"
        opacity=".82"
        d={`M5 0 4 4 5 5 3 9 4.5 10 3 13 3.6 15 2.2 16 4.4 17 3 22 4 26 5 29 5 ${H}H9V0Z`}
      />
      {Array.from({ length: mini ? 76 : 288 }, (_, i) => {
        const y = rand() * H,
          x = 4.6 + rand() ** 3 * 12,
          d = (rand() - 0.63) * 9
        return (
          <path
            key={i}
            d={`M${x} ${y}q${d} ${rand() * 2} ${d * 0.57} ${1 + rand() * 6}`}
            stroke={i % 4 ? 'var(--hair)' : 'var(--shine)'}
            fill="none"
            opacity={0.14 + rand() * 0.52}
            strokeWidth={rand() * 0.62 + 0.2}
          />
        )
      })}
    </svg>
  )
})
const Flecks = memo(function Flecks({ dark, mini }: { dark: boolean; mini: boolean }) {
  const rand = randomFor((dark ? 101 : 93) + (mini ? 1 : 0))
  const W = mini ? 88 : 234,
    H = mini ? 32 : 360
  return (
    <svg aria-hidden="true" className="flecks" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMinYMin slice">
      {Array.from({ length: mini ? 22 : 222 }, (_, i) => {
        let x = rand() * W
        const y = rand() * H
        if (i % 3) x = i % 2 ? W - rand() * 17 : rand() * 18
        const r = rand()
        return (
          <path
            key={i}
            transform={`translate(${x} ${y}) rotate(${rand() * 190})`}
            fill={i % 3 ? 'var(--hair)' : dark ? '#f5bb78' : '#ac733f'}
            opacity={0.18 + rand() * 0.48}
            d={i % 5 ? `M0 0l${1 + r * 7} ${r} -1 .3Z` : `M0 0l${1 + 2 * r} .6 -1.4 ${1.4 * r}Z`}
          />
        )
      })}
    </svg>
  )
})

export function WabiPaper({ dark, mini }: { dark: boolean; mini: boolean }) {
  return (
    <div className="wabi-stock" aria-hidden="true">
      <div className="backing" />
      <div className="skin"><Flecks dark={dark} mini={mini} /></div>
      <Ear mini={mini} />
    </div>
  )
}

export const WabiRubbing = memo(function WabiRubbing() {
  const rand = randomFor(45)
  return (
    <svg className="issue-clock-wabi-rubbing-art" viewBox="0 0 152 24" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <g fill="currentColor">
        <path opacity=".77" d="M0 6 14 4 18 6 29 4 34 6 43 4 53 6 56 9 70 6 80 8 84 10 92 9 98 13 90 15 86 14 78 18 63 16 59 15 51 18 47 17 43 20 32 16 21 20 12 18 0 21Z" />
        <path opacity=".62" d="m0 11 16-5 14 4 19-3 8 5 8-3 5 5-19 1-12-3-9 4-10-1-14 3-6-2ZM96 7l11 1 8 6-8-2-8 3ZM115 9l8 2 4-2 6 3-12 2Z" />
      <path d="M0 7 10 6 7 10 0 15ZM14 15q6-7 12-3l-7 1ZM30 6l13 2-9 4ZM50 12l8 3-5 2ZM70 11l7 4-12-2ZM91 12l8-3-4 4ZM134 10l10 2-7 1Z" />
      </g>
      <path fill="none" stroke="var(--slip-paper)" strokeWidth="1.4" d="M-2 16 9 9 15 14 28 7M21 17q9-1 12-6l8 4 4-6M49 8l4 5 4-3M60 15l8-6 6 3M76 9l4 5 8-4M89 12l8 1" />
      {Array.from({ length: 185 }, (_, i) => (
        <path
          key={i}
          d={`M${rand() * 150} ${rand() * 15 + 3}l${rand() * 2.8} ${rand() * 0.9} -.8 ${rand() * 1.5}Z`}
          fill={i % 4 ? 'currentColor' : 'var(--slip-paper)'}
          opacity={0.36 + rand() * 0.6}
        />
      ))}
    </svg>
  )
})
