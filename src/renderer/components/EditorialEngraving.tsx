const FIGURES = [
  'M16 0C25 0 31 9 31 23S25 46 16 46 1 37 1 23 7 0 16 0ZM16 1.4C10 1.4 8 8 8 23S10 44.6 16 44.6 24 38 24 23 22 1.4 16 1.4Z',
  'M4 45V44C11 43.6 13 43 13 40V7L5 8V6.8Q14 5 19.4 0H20V40C20 43 21 43.6 28 44V45Z',
  'M2 45V43C10 34 23 24 23 12C23 5 20 2 15 2C9 2 6 5 6 8C6 9 11 8 11 12A4 4 0 0 1 3 12C3 5 9 0 17 0C25 0 30 4 30 11C30 21 18 28 6 39H23Q28 39 30 32H31L29 45Z',
  'M7 36C10 36 11 40 8 42C9 44 12 44.6 15 44.6C21 44.6 24 40 24 33C24 25 20 22 10 22V20.5C19 20.5 22 17 22 10C22 4 20 1.5 15 1.5C11 1.5 8 3 8 5A3.8 3.8 0 1 1 4 9C4 4 9 0 16 0C24 0 29 4 29 10C29 16 24 19 18 21C25 21 31 26 31 32C31 41 23 46 15 46C8 46 3 43 3 39A3.6 3.6 0 0 1 7 36Z',
  'M19 0H24V30H31V32H24V40Q24 44 30 44V45H11V44Q17.5 44 17.5 40V32H0V30ZM17.5 5.5 2.4 30H17.5Z',
  'M7 1H28L27 7H8L6.5 19C10 17 13 16 17 16C25 16 31 21 31 30C31 40 23 46 14 46C7 46 2 42 2 38A4 4 0 1 1 9 40Q8 41.5 7 42C9 44 12 44.5 14 44.5C21 44.5 24 39 24 31C24 24 20 20 14 20Q9 20 5 23L4.5 22Z',
  'M8 23C10 19 14 17 18 17C26 17 31 23 31 31C31 40 25 46 16 46C7 46 1 39 1 26C1 11 9 0 21 0C26 0 30 3 30 6A3.6 3.6 0 1 1 24 3Q22 1 20 1.5C12 2 9 10 8 23ZM16 19C11 19 8 24 8 31C8 40 11 44.6 16 44.6S24 41 24 31 21 19 16 19Z',
  'M3 0H4Q4.5 1 7 1H31V3C24 16 20 26 19 40Q18.5 46 15 46C12 46 11 44 11 41C11 33 20 20 27 7H10Q4 7 2 15H1Z',
  'M21 19C28 23 31 27 31 33C31 41 24 46 16 46S1 42 1 35Q1 27 11 23C5 20 3 16 3 11C3 5 8 0 16 0C24 0 29 4 29 10Q29 16 21 19ZM19.6 18.2Q25 15 25 10C25 4 21 1.4 16 1.4C11 1.4 8 4 8 8C8 12 12 14 19.6 18.2ZM12.5 24Q5 28 5 35C5 41 10 44.6 16 44.6C22 44.6 26 41 26 36C26 31 21 29 12.5 24Z'
] as const

export function EditorialNumerals({ value, compact = false }: {
  value: string
  compact?: boolean
}): JSX.Element {
  if (compact) {
    return (
      <span className="issue-editorial-mini-digits" aria-hidden="true">
        {[...value].map((digit, index) => digit === ':'
          ? <i className="issue-editorial-mini-colon" key={index} />
          : <span key={index}>{digit}</span>)}
      </span>
    )
  }

  const spacing = 34
  const digits = [...value]
  const width = digits.length * spacing - (value.includes(':') ? spacing - 14 : 0)
  let position = 0
  return (
    <svg
      className="issue-clock-editorial-numerals"
      viewBox={`-1 -1 ${width + 2} 48`}
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      {digits.map((digit, index) => {
        const left = position
        position += digit === ':' ? 14 : spacing
        return digit === ':'
          ? <path key={index} transform={`translate(${left} 0)`} fill="currentColor"
              d="M7 11l5 6-5 6-5-6zm0 18 5 6-5 6-5-6z" />
          : <path key={index} transform={`translate(${left + 1} 0) ${digit === '9' ? 'rotate(180 16 23)' : ''}`}
              fillRule="evenodd" stroke="currentColor" strokeWidth=".22" strokeLinejoin="round"
              d={FIGURES[digit === '9' ? 6 : Number(digit)]} />
      })}
    </svg>
  )
}

export function EditorialStarburst({ className = 'issue-clock-star' }: { className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="-12 -12 24 24" aria-hidden="true" focusable="false" fill="currentColor">
      {[0, 45, 90, 135].map((angle) => (
        <path key={angle} transform={`rotate(${angle})`}
          d="M-1.1-11.5H1.1L.65-3 1.45 0 .65 3 1.1 11.5H-1.1L-.65 3-1.45 0-.65-3Z" />
      ))}
    </svg>
  )
}

export function EditorialCalendarMark({ className = '' }: { className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path d="M1.5 3.5h15v13h-15zM1.5 6.5h15M5 1v4m8-4v4"
        fill="none" stroke="currentColor" strokeWidth="1.3" />
      {/* 原型 A 的 fill="var(--red)" 因变量未定义而失效，中心格继承根 <svg> 默认黑色；
          不要改成 --ed-red 或 currentColor，否则亮暗两侧都会偏离原型。 */}
      {Array.from({ length: 9 }, (_, index) => (
        <rect key={index}
          className={index === 4 ? 'issue-widget-editorial-calendar-mark-center' : undefined}
          x={4.3 + index % 3 * 4} y={8 + Math.floor(index / 3) * 2.8}
          width={index === 4 ? 2.4 : 1.4} height={index === 4 ? 2.4 : 1.4}
          fill="currentColor" />
      ))}
    </svg>
  )
}

export function EditorialSlash({ className = '' }: { className?: string }): JSX.Element {
  return (
    <svg className={className} viewBox="0 0 10 26" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M9 0h1L1 26H0Z" />
    </svg>
  )
}

export function EditorialArrow({ back = false, className = '' }: {
  back?: boolean
  className?: string
}): JSX.Element {
  return (
    <svg className={className} aria-hidden="true" focusable="false" width="19" height="14"
      viewBox="0 0 20 14" fill="currentColor">
      <path transform={back ? 'rotate(180 10 7)' : undefined}
        d="M1 6.4H15Q12 4 11 1L12 1Q15 5.2 19.5 7Q15 8.8 12 13H11Q12 10 15 7.6H1Z" />
    </svg>
  )
}
