import { useLanguage } from '../state/i18n.js'
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, LocateFixed, MapPin, Moon, Sun } from 'lucide-react'
import { useCampusEnvironment } from '../campus/environment.js'
import '../styles/weather.css'

// Open-Meteo returns numeric WMO weather codes, independent of the UI language.
function condition(code: number, night: boolean) {
  if (code === 0 || code === 1) return { icon: night ? Moon : Sun, label: code === 0 ? 'campus.clear' : 'campus.mostlyClear' }
  if (code === 2 || code === 3) return { icon: Cloud, label: code === 2 ? 'campus.cloudy' : 'campus.overcast' }
  if (code === 45 || code === 48) return { icon: CloudFog, label: 'campus.fog' }
  if (code >= 95) return { icon: CloudLightning, label: 'campus.storm' }
  if (code === 85 || code === 86 || (code >= 71 && code <= 77)) return { icon: CloudSnow, label: 'campus.snow' }
  if (code === 56 || code === 57 || code === 66 || code === 67) return { icon: CloudRain, label: 'campus.freezing' }
  if (code >= 51 && code <= 55) return { icon: CloudDrizzle, label: 'campus.drizzle' }
  if (code >= 80 && code <= 82) return { icon: CloudRain, label: 'campus.showers' }
  if (code === 61 || code === 63 || code === 65) return { icon: CloudRain, label: code === 61 ? 'campus.lightRain' : code === 63 ? 'campus.rain' : 'campus.heavyRain' }
  return { icon: Cloud, label: '' }
}

export function CampusWeather({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t, intlLocale } = useLanguage()
  const { city, point, current, locationError, time, clock, light, stale, timezone } = useCampusEnvironment()
  const place = city?.name ?? (point ? locationError ? t('campus.last') : t('campus.current') : locationError ? t('campus.city') : t('campus.locating'))
  const weather = current && condition(current.weather_code, light.altitude < 0)
  const Icon = weather?.icon ?? (city ? MapPin : LocateFixed)
  const updated = current ? clock.format(current.time * 1000) : ''
  const title = [
    city ? [city.name, city.region].filter(Boolean).join(' · ') : locationError || place,
    timezone, current && [t('campus.weather'), 'Open-Meteo', updated].join(' · '), t('campus.location')
  ].filter(Boolean).join('\n')
  return (
    <div className="campus-weather">
      <button type="button" title={title} onClick={onOpenSettings}>
        <span className="weather-place" dir="auto">{place}</span>
        <time>{time}</time>
        <Icon size={16} aria-hidden />
        {current && weather ? <span>{weather.label && t(weather.label)} <bdi>{Math.round(current.temperature_2m).toLocaleString(intlLocale)}°</bdi></span>
          : locationError || (stale ? t('campus.weather') + ' · ' + t('common.unavailable') : point ? t('campus.weather') + ' · ' + t('common.loading') : '')}
        {stale && current && <span className="gold">{t('providers.stale')} · {updated}</span>}
      </button>
      {current && (
        <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer"
          onClick={event => event.stopPropagation()}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.code === 'Space') event.stopPropagation()
          }}>
          Open-Meteo
        </a>
      )}
    </div>
  )
}
