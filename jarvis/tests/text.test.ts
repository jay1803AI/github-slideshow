import { describe, expect, it } from 'vitest'
import { forSpeech, isNoise, Phraser, readConfirmation, spokenPart } from '../src/main/text'
import { next } from '../src/shared/machine'

const phrases = (s: string) => { const p = new Phraser(); const out: string[] = []; for (const c of s) out.push(...p.push(c)); return [...out, p.flush()].filter(Boolean) }

describe('speech text', () => {
  it('removes markdown, links, citations and emoji', () => {
    expect(forSpeech('**Done** 🎉, see [the docs](https://x.com/a) `now`【1†L2】')).toBe('Done , see the docs now')
    expect(forSpeech('It is 21°C and 40% humid')).toBe('It is 21 degrees Celsius and 40 percent humid')
  })
  it('splits at sentences without losing text or breaking on abbreviations and decimals', () => {
    const s = 'Dr. Banner called. It costs 3.5 million, roughly, and I would advise against it. Shall I decline?'
    expect(phrases(s).join('')).toBe(s)
    expect(phrases(s)[0]).toBe('Dr. Banner called. ')
    expect(phrases(s)).toHaveLength(3)
  })
  it('keeps only the words that were heard', () => {
    expect(spokenPart('one two three four', 500, 1000, true)).toBe('one two')
    expect(spokenPart('one two three four', 1000, 1000, true)).toBe('one two three four')
    expect(spokenPart('one two', 0, 1000, true)).toBe('')
  })
  it('accepts only a clear yes', () => {
    for (const s of ['Yes.', 'Yes, go ahead.', 'sure, do it', 'Okay Jarvis']) expect(readConfirmation(s)).toBe('yes')
    for (const s of ['No', "don't", 'yes, wait, stop', 'cancel that']) expect(readConfirmation(s)).toBe('no')
    for (const s of ['yesterday was nice', 'yes but first what time is it', 'what?']) expect(readConfirmation(s)).toBe('unclear')
  })
  it('ignores phantom transcriptions', () => {
    for (const s of ['', ' Thank you.', '[music]', '...']) expect(isNoise(s)).toBe(true)
    expect(isNoise('Thank you Jarvis, that is all')).toBe(false)
  })
})

it('the state machine refuses impossible moves', () => {
  expect(next('idle', 'LISTEN')).toBe('listening')
  expect(next('boot', 'LISTEN')).toBeNull()
  expect(next('idle', 'TOOL_DONE')).toBeNull()
})
