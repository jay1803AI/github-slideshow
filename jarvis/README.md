# Jarvis

A voice-first desktop assistant. Your interface image is the interface: every animation moves its real pixels.

## Set up

1. Install [Node.js](https://nodejs.org) 22.12 or newer.
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env` and fill in three values:

| Value | Where to get it |
|---|---|
| `GROQ_API_KEY` | console.groq.com, then API Keys, then Create |
| `FISH_API_KEY` | fish.audio/app/api-keys |
| `FISH_VOICE_ID` | Open your voice on fish.audio. The ID is the last part of the page address |

4. Run `npm run dev`.

`.env` is only for development. The installed app asks for the keys in its Settings window and stores them encrypted with your system's keychain. Keys are never logged, and the interface window can never read them.

## Controls

| Action | How |
|---|---|
| Talk | Hold the spacebar |
| Talk from any app | `Ctrl/Cmd+Shift+J`, and again to stop |
| Hands-free | Turn on in Settings, then say "Hey Jarvis" |
| Interrupt | Just talk (hands-free), or hold the spacebar |
| Type instead | `Enter`, type, `Enter` |
| Settings | `,` or right-click |
| Full screen / hide | `F11` / `Esc` |
| Mute / compact | `M` / `C` |
| Alignment and timing overlay | `D` |

Closing the window hides Jarvis in the tray. Choose Quit in the tray to exit and release the microphone. While unmuted, the microphone stays open on your computer so your first word isn't lost. Audio is sent to Groq only after you hold the spacebar, use the shortcut, say the wake word, or talk over a reply.

Use headphones if Jarvis ever interrupts himself: echo cancellation varies by computer.

## Make it yours

- **Change the voice:** put another voice ID in Settings, then press Test connection. Jarvis never swaps voices by himself.
- **Edit the personality:** `persona.md`. In the installed app, edit the copy in the data folder below.
- **Approved apps and sites:** `approved.json`, in the same places. Only `https` sites open.
- **Models:** `src/main/config.ts`.
- **Change the image:** replace `assets/interface.png`, update the positions in `interface-map.json` (0 to 1), and check them with `D`.

Data folder: `%APPDATA%\Jarvis` on Windows, `~/Library/Application Support/Jarvis` on Mac. It holds notes, reminders, settings, and `jarvis.log`, which has the timing of every reply.

## Add a tool

Add one file to `src/main/tools/`. Nothing else needs changing.

```ts
import { str, type Tool } from './index'

export default [{
  name: 'flip_coin', region: 'panel', description: 'Flip a coin.',
  parameters: {}, run: () => (Math.random() < 0.5 ? 'heads' : 'tails')
}] satisfies Tool[]
```

`region` is the part of the interface that lights up. Add `confirm` to anything that sends, deletes, buys or changes settings: it then cannot run until you say yes.

## Build an installer

`npm run dist` builds for the computer you are on. The result is in `release/`.

- **Windows:** creates `Jarvis-Setup-1.0.0.exe`.
- **Mac:** creates `.dmg` files. This must be run on a Mac.

These builds are unsigned, so your computer will warn you. On Windows choose More info, then Run anyway. On a Mac, open System Settings, Privacy & Security, then Open Anyway. To remove the warnings later, buy a Windows code-signing certificate (set `CSC_LINK` and `CSC_KEY_PASSWORD` before `npm run dist`) or join the Apple Developer Program (also set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, which also notarizes). There is no auto-update in version one.

## Tests

`npm test` checks conversation logic, tools, failures, the wake word and speech detection. `npm run test:e2e` drives the real app against local stand-ins, and needs Playwright (`npm i -D playwright`).

## Design decisions

- The clock, date, battery, link and status text in the image are frozen, so live values are drawn in their place, in the same fonts, size and colour. "AC" means no battery was found.
- Storage uses the SQLite built into Electron, and detection runs as WebAssembly, so there are no native modules to rebuild.
- After an interruption, the words you heard are estimated from how much audio played.
- Web search uses Groq's built-in browser search, and weather uses Open-Meteo. Neither needs another key.
- "Hey Jarvis" uses openWakeWord's pre-trained models, licensed CC BY-NC-SA 4.0: **non-commercial use only**. Speech detection is Silero VAD (MIT).
