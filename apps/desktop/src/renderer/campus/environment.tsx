import { useLanguage } from '../state/i18n.js'
import { safeDateTimeFormat, safeTimeZone } from '../state/safeTimeZone.js'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getPosition } from 'suncalc'
import type { CampusCity } from '../../shared/company.js'
import type { DeviceLocation } from '../../shared/iipark-api.js'

export interface CampusLight {
  altitude: number
  azimuth: number
  daylight: number
  twilight: number
  sunlight: number
  cloud: number
  rain: number
  snow: number
  fog: number
  windSpeed: number
  windDirection: number
}

type Coordinates = Pick<CampusCity, 'latitude' | 'longitude'>

async function deviceLocation(): Promise<DeviceLocation | 'timeout' | 'unsupported'> {
  if (window.iipark?.app?.locate) return window.iipark.app.locate()
  if (!navigator.geolocation) return 'unsupported'
  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      resolve({ latitude: +coords.latitude.toFixed(2), longitude: +coords.longitude.toFixed(2) })
    }, error => {
      resolve(error.code === error.PERMISSION_DENIED ? 'denied'
        : error.code === error.TIMEOUT ? 'timeout' : 'unavailable')
    }, { enableHighAccuracy: false, maximumAge: 900000, timeout: 12000 })
  })
}

interface Weather {
  time: number
  temperature_2m: number
  weather_code: number
  cloud_cover: number
  rain: number
  showers: number
  snowfall: number
  visibility: number | null
  wind_speed_10m: number
  wind_direction_10m: number
  direct_normal_irradiance_instant: number | null
}

async function getWeather(point: Coordinates, signal: AbortSignal) {
  const params = new URLSearchParams({
    latitude: String(point.latitude), longitude: String(point.longitude),
    current: 'temperature_2m,weather_code,cloud_cover,rain,showers,snowfall,visibility,wind_speed_10m,wind_direction_10m,direct_normal_irradiance_instant',
    timezone: 'auto', timeformat: 'unixtime', forecast_days: '1'
  })
  const response = await fetch('https://api.open-meteo.com/v1/forecast?' + params, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
  })
  if (!response.ok) throw new Error('weather-request')
  const { current, timezone }: { current: Weather; timezone: string } = await response.json()
  if (![current.time, current.temperature_2m, current.weather_code, current.cloud_cover].every(Number.isFinite)) {
    throw new Error('weather-invalid')
  }
  // Also validate the service's IANA zone before handing it to the clock.
  const validTimeZone = safeTimeZone(timezone)
  if (!validTimeZone) throw new Error('weather-invalid')
  return { current, timezone: validTimeZone }
}

const clamp = (n: number) => Math.max(0, Math.min(1, n))

function lighting(time: number, point?: Coordinates, weather?: Weather): CampusLight {
  // The sky stays neutral until we know the location. No invented solar direction.
  const { altitude, azimuth } = point ? getPosition(new Date(time), point.latitude, point.longitude)
    : { altitude: -9, azimuth: 0 }
  const cloud = weather ? clamp(weather.cloud_cover / 100) : 0
  const fog = weather?.visibility != null ? clamp(1 - weather.visibility / 5000)
    : weather?.weather_code === 45 || weather?.weather_code === 48 ? 0.85 : 0
  const irradiance = weather?.direct_normal_irradiance_instant
  const direct = irradiance == null ? 1 - cloud : Math.sqrt(clamp(irradiance / 850))
  const day = clamp((altitude + 8) / 20)
  // Current accumulations are mm of rain and cm of snow over a 15-minute interval.
  const rain = (weather?.rain ?? 0) + (weather?.showers ?? 0)
  return {
    altitude, azimuth, cloud, fog,
    daylight: day * day * (3 - 2 * day),
    twilight: clamp(1 - Math.abs(altitude - 1) / 9),
    sunlight: clamp(altitude / 9) * direct * (1 - fog) * (1 - 0.55 * cloud),
    rain: clamp(Math.sqrt(rain / 2)),
    snow: clamp(Math.sqrt((weather?.snowfall ?? 0) / 1.4)),
    windSpeed: weather?.wind_speed_10m ?? 0,
    windDirection: weather?.wind_direction_10m ?? 0
  }
}

const LIGHT_TRANSITION_MS = 520
const LIGHT_STEP_MS = 80
const ANGLE_CHANGE_THRESHOLD = 2
const CHANNEL_CHANGE_THRESHOLD = 0.05

function useLightTransition(target: CampusLight) {
  const [shown, setShown] = useState(target)
  const visible = useRef(target)
  useEffect(() => {
    const from = visible.current
    if (target === from) return
    const changed = (Object.keys(target) as (keyof CampusLight)[]).filter(key =>
      Math.abs(target[key] - from[key]) > (key === 'azimuth' || key === 'altitude' ? ANGLE_CHANGE_THRESHOLD : CHANNEL_CHANGE_THRESHOLD))
    if (!changed.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      visible.current = target
      setShown(target)
      return
    }
    // Interpolate the lighting itself, never two copies of the moving characters.
    const start = performance.now()
    const timer = window.setInterval(() => {
      const t = clamp((performance.now() - start) / LIGHT_TRANSITION_MS)
      const next = { ...target }
      for (const key of changed) {
        let delta = target[key] - from[key]
        if (key === 'azimuth' || key === 'windDirection') delta -= Math.round(delta / 360) * 360
        next[key] = from[key] + delta * t * t * (3 - 2 * t)
      }
      if (t === 1) window.clearInterval(timer)
      visible.current = t === 1 ? target : next
      setShown(visible.current)
    }, LIGHT_STEP_MS)
    return () => window.clearInterval(timer)
  }, [target])
  return shown
}

function useEnvironment(city?: CampusCity | null, offline = false) {
  const { t, intlLocale } = useLanguage()
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000))
  useEffect(() => {
    let timer: number
    function sync() {
      window.clearTimeout(timer)
      const now = Date.now()
      setMinute(Math.floor(now / 60000))
      timer = window.setTimeout(sync, 60000 - now % 60000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
    }
  }, [])

  const [device, setDevice] = useState<Coordinates>()
  const [locationError, setLocationError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const manual = !!city
  useEffect(() => {
    setDevice(undefined)
    setLocationError('')
    if (manual || offline) return
    let active = true
    let lastRequest = 0
    async function locate() {
      if (!active || document.hidden || Date.now() - lastRequest < 900000) return
      // macOS can only present the first authorization prompt in the foreground.
      if (window.iipark?.app?.locate && !document.hasFocus()) return
      lastRequest = Date.now()
      const result = await deviceLocation().catch(() => 'unavailable' as const)
      if (!active) return
      if (typeof result === 'string') {
        if (result === 'denied') setDevice(undefined)
        setLocationError({
          denied: 'campus.denied', unavailable: 'campus.unavailable', timeout: 'campus.timeout', unsupported: 'campus.unsupported'
        }[result])
      } else {
        setDevice(result)
        setLocationError('')
      }
    }
    queueMicrotask(locate)
    window.addEventListener('focus', locate)
    document.addEventListener('visibilitychange', locate)
    return () => {
      active = false
      window.removeEventListener('focus', locate)
      document.removeEventListener('visibilitychange', locate)
    }
  }, [manual, attempt, offline])

  const latitude = city?.latitude ?? device?.latitude
  const longitude = city?.longitude ?? device?.longitude
  const point = useMemo(() => latitude == null || longitude == null ? undefined : { latitude, longitude },
    [latitude, longitude])
  const [forecast, setForecast] = useState<{ point: Coordinates; current?: Weather; timezone?: string; failed: boolean }>()
  const quarter = Math.floor(minute / 15)
  useEffect(() => {
    if (!point || offline) return
    const controller = new AbortController()
    getWeather(point, controller.signal).then(data => {
      if (!controller.signal.aborted) setForecast({ point, ...data, failed: false })
    }).catch(() => {
      if (!controller.signal.aborted) {
        setForecast(previous => previous?.point === point ? { ...previous, failed: true } : { point, failed: true })
      }
    })
    return () => controller.abort()
  }, [point, quarter, offline])

  // Never display the previous city's weather during a switch.
  const local = forecast?.point === point ? forecast : undefined
  const current = local?.current
  const timezone = safeTimeZone(city?.timezone) ?? safeTimeZone(local?.timezone)
  const clock = useMemo(() => safeDateTimeFormat(intlLocale, {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }), [timezone, intlLocale])
  // Keep the last complete scene until the next location AND weather are ready.
  // The location label never borrows the old city's readings.
  const scene = !point && locationError && !manual ? undefined : forecast
  const target = useMemo(() => lighting(minute * 60000, scene?.point, scene?.current),
    [minute, scene?.point, scene?.current])
  const light = useLightTransition(target)
  return {
    city, point, timezone, light, current, clock,
    time: !timezone && !locationError && !local ? '–:–' : clock.format(minute * 60000),
    locationError: manual || !locationError ? '' : t(locationError),
    locate: () => setAttempt(n => n + 1),
    stale: !!local?.failed
  }
}

const CampusEnvironment = createContext<ReturnType<typeof useEnvironment> | null>(null)

export function CampusEnvironmentProvider({ city, offline, children }: { city?: CampusCity | null; offline?: boolean; children: ReactNode }) {
  const environment = useEnvironment(city, offline)
  return <CampusEnvironment.Provider value={environment}>{children}</CampusEnvironment.Provider>
}

export function useCampusEnvironment() {
  const environment = useContext(CampusEnvironment)
  if (!environment) throw new Error('Missing campus environment')
  return environment
}
