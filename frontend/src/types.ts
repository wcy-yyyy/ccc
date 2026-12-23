export interface User {
  id: number
  username: string
}

export interface Chat {
  id: number
  title: string
  created_at: string
  updated_at: string
}

export interface Message {
  id: number
  role: 'user' | 'assistant'
  content: string
  reasoning_content: string | null
  model: string | null
  created_at: string
}

export interface ChatDetail extends Chat {
  messages: Message[]
}

export interface TokenResponse {
  access_token: string
  token_type: string
  user: User
}

export interface SendMessageBody {
  content: string
  model: string
  thinking: boolean
}

export type StreamEvent =
  | { type: 'reasoning' | 'delta'; content: string }
  | { type: 'done'; message_id: number; chat_id: number; title: string; usage: unknown }
  | { type: 'error'; message: string }
