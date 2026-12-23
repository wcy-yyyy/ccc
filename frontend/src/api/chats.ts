import type { Chat, ChatDetail, SendMessageBody, StreamEvent } from '../types'
import { ApiError, apiFetch, clearToken, getToken, readErrorDetail } from './client'
import { parseSSE } from './sse'

export function listChats(): Promise<Chat[]> {
  return apiFetch<Chat[]>('/api/chats')
}

export function createChat(title?: string): Promise<Chat> {
  return apiFetch<Chat>('/api/chats', {
    method: 'POST',
    body: JSON.stringify(title ? { title } : {}),
  })
}

export function getChat(id: number): Promise<ChatDetail> {
  return apiFetch<ChatDetail>(`/api/chats/${id}`)
}

export function renameChat(id: number, title: string): Promise<Chat> {
  return apiFetch<Chat>(`/api/chats/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  })
}

export function deleteChat(id: number): Promise<void> {
  return apiFetch<void>(`/api/chats/${id}`, { method: 'DELETE' })
}

export async function sendMessageStream(
  chatId: number,
  body: SendMessageBody,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const detail = await readErrorDetail(res)
    if (res.status === 401) {
      clearToken()
      if (window.location.pathname !== '/login') window.location.href = '/login'
    }
    throw new ApiError(detail, res.status)
  }
  if (!res.body) return

  await parseSSE(res.body, (event, data) => {
    if (event === 'reasoning' || event === 'delta') {
      if (typeof data?.content === 'string') {
        onEvent({ type: event, content: data.content })
      }
    } else if (event === 'done') {
      onEvent({
        type: 'done',
        message_id: data.message_id,
        chat_id: data.chat_id,
        title: data.title,
        usage: data.usage,
      })
    } else if (event === 'error') {
      onEvent({ type: 'error', message: typeof data?.message === 'string' ? data.message : '生成失败' })
    }
  })
}
