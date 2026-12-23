import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import LoginPage from './LoginPage'
import RegisterPage from './RegisterPage'

const login = vi.fn()
const register = vi.fn()

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, login, register, logout: vi.fn() }),
}))

function renderWithRouter(ui: ReactNode) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('LoginPage', () => {
  beforeEach(() => {
    login.mockReset()
    register.mockReset()
  })

  it('submits credentials', async () => {
    login.mockResolvedValue(undefined)
    renderWithRouter(<LoginPage />)
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'alice' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(login).toHaveBeenCalledWith('alice', 'secret123'))
  })

  it('shows error from api', async () => {
    login.mockRejectedValue(new ApiError('用户名或密码错误', 401))
    renderWithRouter(<LoginPage />)
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'alice' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('用户名或密码错误')).toBeInTheDocument()
  })
})

describe('RegisterPage', () => {
  beforeEach(() => {
    login.mockReset()
    register.mockReset()
  })

  it('registers a new user', async () => {
    register.mockResolvedValue(undefined)
    renderWithRouter(<RegisterPage />)
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'bob' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret123' } })
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await waitFor(() => expect(register).toHaveBeenCalledWith('bob', 'secret123'))
  })
})
