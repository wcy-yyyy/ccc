import { useEffect, useRef } from 'react'
import type { Message } from '../types'
import MessageItem from './MessageItem'

interface MessageListProps {
  messages: Message[]
  streaming: boolean
  streamingMessageId: number | null
}

export default function MessageList({ messages, streaming, streamingMessageId }: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' })
  }, [messages])

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-lg font-bold text-white">
          DS
        </div>
        <h2 className="text-xl font-semibold text-gray-800">有什么可以帮你的？</h2>
        <p className="mt-1 text-sm text-gray-500">在下方输入问题开始对话，可选择模型与深度思考模式</p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6">
      <div className="mx-auto max-w-3xl space-y-6">
        {messages.map((m) => (
          <MessageItem
            key={`${m.id}-${m.role}`}
            message={m}
            streaming={streaming && m.id === streamingMessageId}
          />
        ))}
        <div ref={bottomRef} />
      </div>
    </div>
  )
}
