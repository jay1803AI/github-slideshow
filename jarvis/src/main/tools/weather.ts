import { str, type Tool } from './index'

const CODES: Record<number, string> = {
  0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  56: 'freezing drizzle', 57: 'freezing drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow',
  73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'violent showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'thunderstorms', 96: 'thunderstorms with hail', 99: 'severe thunderstorms with hail'
}
const get = async (url: string, signal: AbortSignal) => {
  const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
  if (!res.ok) throw new Error(`The weather service answered ${res.status}.`)
  return res.json() as Promise<any>
}

export default [{
  name: 'get_weather', region: 'link', description: 'Current weather and a three-day forecast from Open-Meteo.',
  parameters: { city: { type: 'string', description: "Omit for the user's home city." }, units: { type: 'string', enum: ['fahrenheit', 'celsius'] } },
  run: async ({ city, units }, ctx) => {
    const name = str(city || ctx.homeCity, 80)
    const geo = await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(name)}`, ctx.signal)
    const place = geo.results?.[0]
    if (!place) throw new Error(`No place called ${name} was found.`)
    const c = units === 'celsius'
    const w = await get(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&timezone=auto&forecast_days=3` +
      '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      `&temperature_unit=${c ? 'celsius' : 'fahrenheit'}&wind_speed_unit=${c ? 'kmh' : 'mph'}`, ctx.signal)
    return {
      source: 'Open-Meteo', place: [place.name, place.admin1, place.country].filter(Boolean).join(', '), units: c ? 'celsius, km/h' : 'fahrenheit, mph',
      now: { temperature: w.current.temperature_2m, feels_like: w.current.apparent_temperature, wind: w.current.wind_speed_10m, sky: CODES[w.current.weather_code] ?? 'unknown' },
      days: w.daily.time.map((date: string, i: number) => ({ date, sky: CODES[w.daily.weather_code[i]] ?? 'unknown', high: w.daily.temperature_2m_max[i], low: w.daily.temperature_2m_min[i], rain_chance: w.daily.precipitation_probability_max[i] }))
    }
  }
}] satisfies Tool[]
