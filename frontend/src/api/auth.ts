import type { TokenResponse, User } from '../types'
import { apiFetch } from './client'

export function register(username: string, password: string): Promise<TokenResponse> {
  return apiFetch<TokenResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function login(username: string, password: string): Promise<TokenResponse> {
  return apiFetch<TokenResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function me(): Promise<User> {
  return apiFetch<User>('/api/auth/me')
}
