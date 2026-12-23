import { describe, expect, it } from 'vitest'
import { parseSSE } from './sse'

const enc = new TextEncoder()

function streamFrom(chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((c) => controller.enqueue(c))
      controller.close()
    },
  })
}

describe('parseSSE', () => {
  it('handles a chinese payload split across chunks', async () => {
    const full = enc.encode('event: delta\ndata: {"content":"你好"}\n\n')
    const cut = full.length - 5
    const events: unknown[] = []
    await parseSSE(streamFrom([full.slice(0, cut), full.slice(cut)]), (event, data) => {
      events.push([event, data])
    })
    expect(events).toEqual([['delta', { content: '你好' }]])
  })

  it('parses multiple events and ignores malformed data', async () => {
    const text =
      'event: reasoning\ndata: {"content":"想"}\n\n' +
      'event: delta\ndata: {bad json\n\n' +
      'event: done\ndata: {"message_id":1,"chat_id":2}\n\n'
    const events: unknown[] = []
    await parseSSE(streamFrom([enc.encode(text)]), (event, data) => {
      events.push([event, data])
    })
    expect(events).toEqual([
      ['reasoning', { content: '想' }],
      ['done', { message_id: 1, chat_id: 2 }],
    ])
  })
})
