import { useLanguage } from '../state/i18n.js'
import { Check, LocateFixed, MapPin, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CampusCity } from '../../shared/company.js'
import { useCampusEnvironment } from '../campus/environment.js'
import { safeTimeZone } from '../state/safeTimeZone.js'

interface SearchResult {
  id: number
  name: string
  latitude: number
  longitude: number
  timezone: string
  admin1?: string
  admin2?: string
  country?: string
}

async function searchCities(query: string, signal: AbortSignal, language: string) {
  const params = new URLSearchParams({ name: query, count: '8', language })
  const response = await fetch('https://geocoding-api.open-meteo.com/v1/search?' + params, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
  })
  if (!response.ok) throw new Error('city-search')
  const { results = [] }: { results?: SearchResult[] } = await response.json()
  return results.filter(item => item.name && safeTimeZone(item.timezone) && Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
}

function cityFromResult(result: SearchResult): CampusCity {
  const { name, latitude, longitude, timezone, admin1, admin2, country } = result
  const region = [...new Set([admin2, admin1, country])].filter(part => part && part !== name).join(' · ')
  return { name, latitude, longitude, timezone, region }
}

// null follows the device. undefined is an unfinished manual search.
export function CampusLocation({ value, onChange }: {
  value: CampusCity | null | undefined
  onChange: (next: CampusCity | null | undefined) => void
}) {
  const { t, intlLocale } = useLanguage()
  const language = new Intl.Locale(intlLocale).language
  const { city, point, timezone, locationError, locate } = useCampusEnvironment()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [hint, setHint] = useState('')
  const search = value === undefined ? query.trim() : ''
  useEffect(() => {
    if (search.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const list = await searchCities(search, controller.signal, language)
        if (controller.signal.aborted) return
        setResults(list)
        setHint(list.length ? '' : 'campus.noCity')
      } catch {
        if (!controller.signal.aborted) setHint('campus.network')
      }
    }, 350)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [search, language])

  function edit(text: string) {
    setQuery(text)
    setResults([])
    setHint(text.trim().length >= 2 ? 'campus.searching' : '')
    onChange(undefined)
  }
  function choose(result: SearchResult) {
    onChange(cityFromResult(result))
    setQuery('')
    setResults([])
    setHint('')
  }
  return (
    <div className="iipark-field campus-location">
      <label>{t('campus.location')}</label>
      <div className="location-modes">
        <button type="button" className="small" aria-pressed={value === null} onClick={() => onChange(null)}>
          <LocateFixed size={15} />{t('campus.auto')}
        </button>
        <button type="button" className="small" aria-pressed={value !== null}
          onClick={() => { if (value === null) edit('') }}>
          <MapPin size={15} />{t('campus.manual')}
        </button>
        {value === null && <span>{city ? t('campus.afterSave') : locationError ||
          (point ? t('campus.current') + ' · ' + (timezone || t('campus.timezone') + '…') : t('campus.locating'))}</span>}
        {value === null && locationError && <button type="button" className="small" onClick={locate}>{t('common.retry')}</button>}
      </div>
      {value !== null && <>
        <div className="location-search">
          <Search size={16} aria-hidden />
          <input type="search" autoFocus aria-label={t('campus.search')} autoComplete="off"
            value={value ? [value.name, value.region].filter(Boolean).join(' · ') : query}
            dir="auto" placeholder={t('campus.search') + ' · Tokyo, New York'}
            onFocus={event => event.currentTarget.select()}
            onChange={event => edit(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !value) {
                event.preventDefault()
                if (results[0]) choose(results[0])
              }
            }} />
          {value && <Check size={16} className="mint" aria-hidden />}
        </div>
        {hint && <small role="status">{t(hint)}</small>}
        {results.length > 0 && <div className="city-results" aria-label={t('campus.results')}>
          {results.map(result => {
            const option = cityFromResult(result)
            return <button type="button" key={result.id} onClick={() => choose(result)}>
              <b dir="auto">{option.name}</b><span dir="auto">{option.region}</span><small dir="ltr">{option.timezone}</small>
            </button>
          })}
        </div>}
      </>}
      <small>
        {value === null && t('campus.coordinates')}
        {t('campus.light')} · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>
        {value !== null && <> · {t('campus.cities')} · <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a></>}
        {' · '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
      </small>
    </div>
  )
}
