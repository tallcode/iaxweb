import type { CreateUserInput, UpdateUserInput } from '@iaxweb/contracts'
import { adminSessionSchema, adminUsersPageSchema, createUserSchema, updateUserSchema } from '@iaxweb/contracts'
import { ApiError, parseInput, request, requestJson } from './client'

function userUrl(username: string): string {
  // Browsers collapse standalone dot segments, even when the dots are percent-encoded.
  if (username === '.' || username === '..')
    return `/api/admin/users/by-name/@${username}`
  return `/api/admin/users/${encodeURIComponent(username)}`
}

export const usersApi = {
  list(signal?: AbortSignal) { return requestJson('/api/admin/users', adminUsersPageSchema, { signal }) },
  create(input: CreateUserInput) {
    return requestJson('/api/admin/users', adminSessionSchema, { method: 'POST', body: parseInput(createUserSchema, input, '请填写有效的用户名、密码和角色') })
  },
  update(username: string, input: UpdateUserInput) {
    return requestJson(userUrl(username), adminSessionSchema, { method: 'PATCH', body: parseInput(updateUserSchema, input, '请提供有效的用户修改信息') })
  },
  async delete(username: string): Promise<void> {
    const response = await request(userUrl(username), { method: 'DELETE' })
    if (response.status !== 204)
      throw new ApiError('protocol', '服务器未确认删除用户', response.status)
  },
}
