import Captcha, { VerifyIntelligentCaptchaResponse } from '@alicloud/captcha20230305'
import { afterEach, expect, it, vi } from 'vitest'
import { createCaptchaVerifier } from '../src/server.js'

const settings = { region: 'cn', prefix: 'example', sceneId: 'scene' } as const
const config = { ...settings, accessKeyId: 'private-id', accessKeySecret: 'private-secret' }

afterEach(() => vi.restoreAllMocks())

it('exposes only public settings and verifies the supplied token against the configured scene', async () => {
  const sdk = vi.spyOn(Captcha.default.prototype, 'verifyIntelligentCaptcha')
  sdk.mockResolvedValue(new VerifyIntelligentCaptchaResponse({
    body: { success: true, result: { verifyResult: true, verifyCode: 'T001' } },
  }))
  const captcha = createCaptchaVerifier(config)
  expect(captcha.settings).toEqual(settings)
  expect(await captcha.verify('param')).toEqual({ status: 'verified' })
  expect(sdk).toHaveBeenCalledWith(expect.objectContaining({ sceneId: settings.sceneId, captchaVerifyParam: 'param' }))
})

it.each([
  { success: false, verifyResult: true, verifyCode: 'T001' },
  { success: true, verifyResult: false, verifyCode: 'T001' },
  { success: true, verifyResult: true, verifyCode: 'T002' },
  { success: true, verifyResult: true, verifyCode: 'T005' },
  { success: true, verifyResult: false, verifyCode: 'F003' },
])('rejects a non-production or unsuccessful check %o', async ({ success, verifyResult, verifyCode }) => {
  vi.spyOn(Captcha.default.prototype, 'verifyIntelligentCaptcha').mockResolvedValue(new VerifyIntelligentCaptchaResponse({
    body: { success, result: { verifyResult, verifyCode }, requestId: 'request' },
  }))
  expect(await createCaptchaVerifier(config).verify('param')).toEqual({ status: 'rejected', verifyCode, requestId: 'request' })
})

it('limits concurrent checks, masks SDK errors and frees slots after failure', async () => {
  const sdk = vi.spyOn(Captcha.default.prototype, 'verifyIntelligentCaptcha').mockRejectedValue(new Error('Sensitive SDK details'))
  const captcha = createCaptchaVerifier(config)
  const pending = Array.from({ length: 16 }, () => captcha.verify('param'))
  expect(await captcha.verify('overflow')).toEqual({ status: 'busy' })
  expect(sdk).toHaveBeenCalledTimes(16)
  for (const result of await Promise.all(pending))
    expect(result).toEqual({ status: 'unavailable' })
  expect(await captcha.verify('retry')).toEqual({ status: 'unavailable' })
  expect(sdk).toHaveBeenCalledTimes(17)
})
