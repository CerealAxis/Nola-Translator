import { useEffect, useState } from 'react'

const preference = 'nola.live.display-language'

export function useDisplayLanguage(sessionId: string | null) {
  const read = () => {
    const [id, language] = (localStorage.getItem(preference) ?? '').split(':')
    return sessionId && id === sessionId ? language : undefined
  }
  const [language, setLanguage] = useState(read)
  useEffect(() => {
    setLanguage(read())
    const changed = (event: StorageEvent) => {
      if (event.key === preference) setLanguage(read())
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [sessionId])
  return [language, (code: string) => {
    if (sessionId) localStorage.setItem(preference, sessionId + ':' + code)
    setLanguage(code)
  }] as const
}
