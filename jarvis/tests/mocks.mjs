// Local stand-ins that follow the documented Groq and Fish Audio protocols.
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { decode, encode } from '@msgpack/msgpack'

export async function startMocks(opts = {}) {
  const o = { transcript: 'What time is it?', script: null, groqStatus: {}, wsRefuse: 0, voiceError: '', restStatus: 200, llmDelay: 5, msPerChar: 65, socketDrop: false, ...opts }
  const seen = { chat: [], stt: [], fishStart: [], fishText: [], rest: [], wsHeaders: [], cancelled: 0 }
  const body = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))) })
  // Speech-like audio: a buzzing vowel with syllables, 24 kHz mono.
  const tone = (chars) => {
    const n = Math.round(chars * o.msPerChar / 1000 * 24000)
    const out = new Int16Array(n)
    for (let i = 0; i < n; i++) {
      const t = i / 24000
      const env = 0.15 + 0.85 * Math.abs(Math.sin(t * 9))
      out[i] = env * 9000 * (Math.sin(t * 2 * Math.PI * 140) + 0.5 * Math.sin(t * 2 * Math.PI * 700) + 0.3 * Math.sin(t * 2 * Math.PI * 2300))
    }
    return Buffer.from(out.buffer)
  }
  const server = http.createServer(async (req, res) => {
    const raw = await body(req)
    const json = (code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)) }
    if (req.url === '/groq/models') return json(200, { data: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'whisper-large-v3-turbo'].map((id) => ({ id })) })
    if (req.url === '/groq/audio/transcriptions') {
      seen.stt.push(raw)
      if (o.groqStatus.stt) return json(o.groqStatus.stt, { error: { message: 'refused' } })
      return json(200, { text: typeof o.transcript === 'function' ? o.transcript(seen.stt.length) : o.transcript })
    }
    if (req.url === '/groq/chat/completions') {
      const q = JSON.parse(raw)
      seen.chat.push(q)
      if (o.groqStatus[q.model]) return json(o.groqStatus[q.model], { error: { message: 'limited' } })
      if (!q.stream) return json(200, { choices: [{ message: { content: 'Per Reuters, all is well【1†L1】.' } }] })
      const reply = o.script ? o.script(q, seen.chat.length) : { text: "It's just past ten, sir. You have nothing else on the books this evening, which I'd call a rare luxury." }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      req.on('close', () => {}); res.on('close', () => { if (!res.writableEnded) seen.cancelled++ })
      const send = (delta) => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`)
      for (const w of (reply.text ?? '').match(/\S+\s*/g) ?? []) { if (res.destroyed) return; send({ content: w }); await new Promise((r) => setTimeout(r, o.llmDelay)) }
      for (const [i, c] of (reply.calls ?? []).entries()) {
        const a = JSON.stringify(c.args)
        send({ tool_calls: [{ index: i, id: `call_${i}`, function: { name: c.name, arguments: a.slice(0, 3) } }] })
        send({ tool_calls: [{ index: i, function: { arguments: a.slice(3) } }] })
      }
      res.end('data: [DONE]\n\n')
      return
    }
    if (req.url === '/fish/tts') {
      const q = JSON.parse(raw)
      seen.rest.push({ body: q, headers: req.headers })
      if (o.restStatus !== 200) return json(o.restStatus, { message: 'refused' })
      res.writeHead(200); res.end(tone(q.text.length)); return
    }
    if (req.url.startsWith('/fish/model/')) return req.url.endsWith('/bad') ? json(404, { message: 'not found' }) : json(200, { title: 'Test Voice' })
    json(404, {})
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    if (o.wsRefuse) { socket.end(`HTTP/1.1 ${o.wsRefuse} Refused\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno`); return }
    seen.wsHeaders.push(req.headers)
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', async (d) => {
        const m = decode(d)
        const out = (v) => ws.readyState === 1 && ws.send(encode(v))
        if (m.event === 'start') { seen.fishStart.push(m.request); if (o.voiceError) out({ event: 'error', error: o.voiceError }) }
        if (m.event === 'text') {
          seen.fishText.push(m.text)
          if (o.socketDrop) return ws.terminate()
          // Odd-sized pieces, as a network would deliver them.
          const a = tone(m.text.length)
          for (let i = 0; i < a.length; i += 4801) out({ event: 'audio', audio: a.subarray(i, i + 4801) })
        }
        if (m.event === 'stop') out({ event: 'finish', reason: 'stop' })
      })
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const p = server.address().port
  return {
    seen, options: o,
    urls: { groq: `http://127.0.0.1:${p}/groq`, fishLive: `ws://127.0.0.1:${p}/fish/live`, fishRest: `http://127.0.0.1:${p}/fish/tts`, fishModel: `http://127.0.0.1:${p}/fish/model` },
    close: () => { wss.clients.forEach((c) => c.terminate()); server.closeAllConnections(); server.close() }
  }
}
