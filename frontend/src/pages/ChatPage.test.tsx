import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as chatsApi from '../api/chats'
import ChatPage from './ChatPage'

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, username: 'alice' },
    loading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  }),
}))

vi.mock('../api/chats', () => ({
  listChats: vi.fn(),
  createChat: vi.fn(),
  getChat: vi.fn(),
  renameChat: vi.fn(),
  deleteChat: vi.fn(),
  sendMessageStream: vi.fn(),
}))

function makeChat(id: number, title: string) {
  return { id, title, created_at: '2026-12-23T00:00:00', updated_at: '2026-12-23T00:00:00' }
}

function makeDetail(id: number, title: string, content: string) {
  return {
    ...makeChat(id, title),
    messages: [
      {
        id: id * 10,
        role: 'user' as const,
        content,
        reasoning_content: null,
        model: null,
        created_at: '2026-12-23T00:00:00',
      },
    ],
  }
}

describe('ChatPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(chatsApi.listChats).mockResolvedValue([makeChat(1, 'A'), makeChat(2, 'B')])
    vi.mocked(chatsApi.sendMessageStream).mockResolvedValue(undefined)
  })

  it('ignores a stale getChat response after switching conversations', async () => {
    let resolveA: (value: ReturnType<typeof makeDetail>) => void = () => {}
    const pendingA = new Promise<ReturnType<typeof makeDetail>>((resolve) => {
      resolveA = resolve
    })
    vi.mocked(chatsApi.getChat).mockImplementation((id: number) =>
      id === 1 ? pendingA : Promise.resolve(makeDetail(2, 'B', '来自B')),
    )

    render(
      <MemoryRouter initialEntries={['/chat/1']}>
        <Routes>
          <Route
            path="/chat/:id"
            element={
              <>
                <Link to="/chat/2">切换</Link>
                <ChatPage />
              </>
            }
          />
          <Route path="/chat" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByText('切换'))
    expect(await screen.findByText('来自B')).toBeInTheDocument()

    await act(async () => {
      resolveA(makeDetail(1, 'A', '来自A'))
      await Promise.resolve()
    })

    expect(screen.queryByText('来自A')).not.toBeInTheDocument()
    expect(screen.getByText('来自B')).toBeInTheDocument()
  })

  it('does not create two chats when send is triggered while creating', async () => {
    vi.mocked(chatsApi.listChats).mockResolvedValue([])
    let resolveCreate: (value: ReturnType<typeof makeChat>) => void = () => {}
    vi.mocked(chatsApi.createChat).mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )

    render(
      <MemoryRouter initialEntries={['/chat']}>
        <Routes>
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:id" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const textarea = screen.getByPlaceholderText(/输入消息/)
    fireEvent.change(textarea, { target: { value: '你好' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })

    await waitFor(() => expect(chatsApi.createChat).toHaveBeenCalledTimes(1))
    expect(textarea).toBeDisabled()
    fireEvent.change(textarea, { target: { value: '第二条' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(chatsApi.createChat).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveCreate(makeChat(99, '新对话'))
      await Promise.resolve()
    })

    await waitFor(() => expect(chatsApi.sendMessageStream).toHaveBeenCalledTimes(1))
    expect(chatsApi.createChat).toHaveBeenCalledTimes(1)
  })
})
