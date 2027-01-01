import type { ModelManagementView } from '@/routes'

const artwork = {
  MT: <>
    <g transform="rotate(-10 45 37)">
      <rect x="14" y="11" width="61" height="54" rx="12" fill="var(--art-soft)" />
      <path d="M30 52 43 24l13 28m-21-9h16" stroke="var(--primary)" strokeWidth="4" />
    </g>
    <g transform="rotate(8 87 57)">
      <rect x="58" y="31" width="59" height="54" rx="12" fill="var(--card)" />
      <path d="M73 49h29M87 42v7m9 1q-4 16-22 23m5-18q6 12 22 18" strokeWidth="3.5" />
    </g>
  </>,
  ASR: <>
    <path d="M8 44v6m8-16v26m8-38v50m8-38v26m64-32v38m8-47v56m8-42v28m8-18v8" stroke="var(--primary)" strokeWidth="4" />
    <rect x="49" y="10" width="30" height="51" rx="15" fill="var(--art-soft)" />
    <path d="M50 30h9m-9 8h9m10-8h9m-9 8h9" stroke="var(--primary)" />
    <path d="M40 45a24 24 0 0 0 48 0M64 70v14m-12 0h24" strokeWidth="4" />
  </>,
  TTS: <>
    <rect x="9" y="17" width="61" height="61" rx="10" fill="var(--art-soft)" stroke="var(--primary)" />
    <path d="M20 32h33M20 43h21m-21 11h12m-12 11h23" strokeWidth="4" />
    <path d="M46 39h13l21-17v55L59 60H46q-4 0-4-4V43q0-4 4-4Z" fill="var(--art-soft)" />
    <path d="M91 37q10 12 0 25m10-35q19 22 0 45m10-55q26 32 0 65" strokeWidth="3.5" stroke="var(--primary)" />
  </>,
  S2S: <>
    <path d="M17 28q30-33 77-11l-5-12m5 12-14 4M111 68Q81 101 34 79l5 12m-5-12 14-4" />
    <path d="M9 46v5m9-14v23m9-32v41m9-30v19m9-24v29m9-19v9" strokeWidth="5" />
    <path d="M74 43v10m9-22v34m9-28v22m9-33v44m9-33v22m9-14v6" strokeWidth="5" stroke="var(--primary)" />
  </>,
  LLM: <>
    <path d="M51 35h51q15 0 15 15v15q0 11-11 14v10L89 79H51q-14 0-14-14V50q0-15 14-15Z" fill="var(--art-soft)" />
    <path d="M27 10h49q14 0 14 14v24q0 14-14 14H43L23 75V61Q11 58 11 46V25Q11 10 27 10Z" fill="var(--card)" />
    <path d="M32 36h.1m18 0h.1m18 0h.1" stroke="var(--primary)" strokeWidth="8" />
  </>,
  OCR: <>
    <rect x="29" y="15" width="70" height="66" rx="7" fill="var(--art-soft)" stroke="var(--primary)" />
    <path d="M11 29V11h18m70 0h18v18m0 38v18H99m-70 0H11V67M41 29h46M41 38h30m-30 22h46m-46 9h25" strokeWidth="4" />
    <path d="M6 49h116" strokeWidth="4" stroke="var(--primary)" />
  </>,
  detect: <>
    <g transform="rotate(-7 64 48)">
      <rect x="18" y="12" width="92" height="72" rx="5" fill="var(--card)" />
      <path d="M26 20h40L47 76H26ZM74 20h28v56H55Z" fill="var(--art-soft)" stroke="var(--primary)" />
      <path d="m56 76 23-24 23 24M26 66l15-14 9 9" />
    </g>
    <path d="M91 13c-31 0-35 33-10 36l-5 12 17-12c29 0 31-36-2-36Z" fill="var(--art-soft)" />
    <path d="M80 31h.1m10 0h.1m10 0h.1" stroke="var(--primary)" strokeWidth="5" />
    <rect x="9" y="23" width="46" height="32" rx="6" fill="var(--card)" stroke="var(--primary)" strokeDasharray="5 5" />
    <path d="M19 35h26m-26 8h15" />
  </>,
  inpaint: <>
    <rect x="10" y="18" width="84" height="63" rx="9" fill="var(--art-soft)" stroke="var(--primary)" />
    <circle cx="33" cy="36" r="7" fill="var(--primary)" stroke="none" />
    <path d="m14 70 25-20 14 11 17-19 23 21v10q0 8-8 8H19q-5 0-5-11Z" fill="var(--card)" />
    <path d="M65 60q-12-4-15 7t-10 12q30 7 34-10Z" fill="var(--card)" />
    <path d="M65 60 108 9q7-7 12 0 4 5-2 11L74 69Z" fill="var(--art-soft)" />
    <path d="m77 49 7 7" stroke="var(--primary)" strokeWidth="4" />
  </>,
}

export function CategoryArtwork({ category }: { category: ModelManagementView }) {
  return <svg aria-hidden="true" className="model-category__art" viewBox="0 0 128 96"
    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
    {artwork[category]}
  </svg>
}
