import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '../api/client'
import {
  createChat,
  deleteChat,
  getChat,
  listChats,
  renameChat,
  sendMessageStream,
} from '../api/chats'
import Composer from '../components/Composer'
import MessageList from '../components/MessageList'
import Sidebar from '../components/Sidebar'
import { useAuth } from '../context/AuthContext'
import type { Chat, Message } from '../types'

export default function ChatPage() {
  const { id: idParam } = useParams()
  const navigate = useNavigate()
  const { user, logout } = useAuth()

  const [chats, setChats] = useState<Chat[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingMessageId, setStreamingMessageId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [model, setModel] = useState('deepseek-v4-flash')
  const [thinking, setThinking] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const pendingNewChatRef = useRef<number | null>(null)
  const activeIdRef = useRef<number | null>(null)
  const sendingRef = useRef(false)

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    listChats()
      .then(setChats)
      .catch((err) => setError(err instanceof ApiError ? err.message : '加载会话列表失败'))
  }, [])

  useEffect(() => {
    if (idParam === undefined) {
      activeIdRef.current = null
      setActiveId(null)
      setMessages([])
      setError(null)
      setLoadingMessages(false)
      return
    }
    const id = Number(idParam)
    if (!Number.isInteger(id)) {
      navigate('/chat', { replace: true })
      return
    }
    activeIdRef.current = id
    setActiveId(id)
    if (pendingNewChatRef.current === id) {
      pendingNewChatRef.current = null
      return
    }
    let cancelled = false
    setLoadingMessages(true)
    setError(null)
    getChat(id)
      .then((detail) => {
        if (cancelled || activeIdRef.current !== id) return
        setMessages(detail.messages)
        setChats((prev) =>
          prev.map((c) => (c.id === id ? { ...c, title: detail.title, updated_at: detail.updated_at } : c)),
        )
      })
      .catch((err) => {
        if (cancelled || activeIdRef.current !== id) return
        if (err instanceof ApiError && err.status === 404) {
          navigate('/chat', { replace: true })
          setChats((prev) => prev.filter((c) => c.id !== id))
          return
        }
        setError(err instanceof ApiError ? err.message : '加载会话失败')
      })
      .finally(() => {
        if (!cancelled && activeIdRef.current === id) setLoadingMessages(false)
      })
    return () => {
      cancelled = true
    }
  }, [idParam, navigate])

  const handleNew = useCallback(() => {
    if (streaming) return
    setError(null)
    navigate('/chat')
  }, [navigate, streaming])

  const handleSelect = useCallback(
    (id: number) => {
      if (streaming || id === activeId) return
      navigate(`/chat/${id}`)
    },
    [activeId, navigate, streaming],
  )

  const handleRename = useCallback(async (chat: Chat) => {
    const title = window.prompt('重命名会话', chat.title)
    if (title === null) return
    const trimmed = title.trim()
    if (!trimmed || trimmed.length > 100) return
    try {
      const updated = await renameChat(chat.id, trimmed)
      setChats((prev) => prev.map((c) => (c.id === chat.id ? { ...c, title: updated.title } : c)))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重命名失败')
    }
  }, [])

  const handleDelete = useCallback(
    async (chat: Chat) => {
      if (!window.confirm(`确定删除会话「${chat.title}」吗？`)) return
      try {
        await deleteChat(chat.id)
        setChats((prev) => prev.filter((c) => c.id !== chat.id))
        if (chat.id === activeIdRef.current) {
          setMessages([])
          setActiveId(null)
          navigate('/chat', { replace: true })
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : '删除失败')
      }
    },
    [navigate],
  )

  const handleLogout = useCallback(() => {
    abortRef.current?.abort()
    logout()
    navigate('/login')
  }, [logout, navigate])

  async function handleSend() {
    const text = input.trim()
    if (!text || streaming || sendingRef.current) return
    sendingRef.current = true
    setError(null)
    setInput('')

    try {
      let chatId = activeId
      if (chatId === null) {
        setCreating(true)
        try {
          const chat = await createChat()
          chatId = chat.id
          setChats((prev) => [chat, ...prev])
          pendingNewChatRef.current = chat.id
          setActiveId(chat.id)
          activeIdRef.current = chat.id
          navigate(`/chat/${chat.id}`, { replace: true })
        } catch (err) {
          setInput(text)
          setError(err instanceof ApiError ? err.message : '创建会话失败')
          return
        } finally {
          setCreating(false)
        }
      }

      const now = new Date().toISOString()
      const userId = -Date.now()
      const assistantId = userId - 1
      const userMsg: Message = {
        id: userId,
        role: 'user',
        content: text,
        reasoning_content: null,
        model: null,
        created_at: now,
      }
      const assistantMsg: Message = {
        id: assistantId,
        role: 'assistant',
        content: '',
        reasoning_content: null,
        model,
        created_at: now,
      }
      setMessages((prev) => [...prev, userMsg, assistantMsg])
      setStreaming(true)
      setStreamingMessageId(assistantId)

      const controller = new AbortController()
      abortRef.current = controller

      try {
        await sendMessageStream(
          chatId,
          { content: text, model, thinking },
          (event) => {
            if (activeIdRef.current !== chatId) return
            if (event.type === 'delta' || event.type === 'reasoning') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: event.type === 'delta' ? m.content + event.content : m.content,
                        reasoning_content:
                          event.type === 'reasoning'
                            ? (m.reasoning_content ?? '') + event.content
                            : m.reasoning_content,
                      }
                    : m,
                ),
              )
            } else if (event.type === 'done') {
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, id: event.message_id } : m)),
              )
              setStreamingMessageId(event.message_id)
              setChats((prev) =>
                prev.map((c) =>
                  c.id === event.chat_id
                    ? { ...c, title: event.title, updated_at: new Date().toISOString() }
                    : c,
                ),
              )
            } else if (event.type === 'error') {
              setError(event.message)
            }
          },
          controller.signal,
        )
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          // 用户主动停止：保留已生成内容
        } else if (err instanceof ApiError) {
          setError(err.message)
          setInput(text)
          setMessages((prev) => prev.filter((m) => m.id !== assistantId && m.id !== userId))
        } else {
          setError('发送失败，请稍后重试')
          setInput(text)
        }
      } finally {
        setStreaming(false)
        setStreamingMessageId(null)
        abortRef.current = null
      }
    } finally {
      sendingRef.current = false
    }
  }

  function handleStop() {
    abortRef.current?.abort()
  }

  const activeChat = chats.find((c) => c.id === activeId) ?? null

  return (
    <div className="flex h-screen overflow-hidden bg-white">
      <Sidebar
        chats={chats}
        activeId={activeId}
        username={user?.username ?? ''}
        busy={streaming || creating}
        onNew={handleNew}
        onSelect={handleSelect}
        onRename={handleRename}
        onDelete={handleDelete}
        onLogout={handleLogout}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center border-b border-gray-200 px-4">
          <h1 className="truncate text-sm font-medium text-gray-700">
            {activeChat?.title ?? 'DeepSeek 聊天'}
          </h1>
        </header>
        {loadingMessages ? (
          <div className="flex flex-1 items-center justify-center text-sm text-gray-400">
            加载消息中…
          </div>
        ) : (
          <MessageList
            messages={messages}
            streaming={streaming}
            streamingMessageId={streamingMessageId}
          />
        )}
        {error && (
          <div className="mx-auto w-full max-w-3xl px-4">
            <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</div>
          </div>
        )}
        <Composer
          value={input}
          onChange={setInput}
          disabled={loadingMessages || creating}
          streaming={streaming}
          model={model}
          thinking={thinking}
          onModelChange={setModel}
          onThinkingChange={setThinking}
          onSend={handleSend}
          onStop={handleStop}
        />
      </main>
    </div>
  )
}
