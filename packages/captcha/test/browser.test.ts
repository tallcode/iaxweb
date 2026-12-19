// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
  delete window.AliyunCaptchaConfig
  delete window.initAliyunCaptcha
  document.getElementById('iaxweb-captcha')?.remove()
  document.querySelector('script[src*="aliyunCaptcha"]')?.remove()
})

it('keeps the SDK unloaded for disabled features and rejects invalid settings', async () => {
  const { createCaptcha } = await import('../src/browser.js')
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ enabled: false }))
    .mockResolvedValueOnce(Response.json({})))
  await expect(createCaptcha('/disabled').challenge()).resolves.toBeUndefined()
  await expect(createCaptcha('/invalid').challenge()).rejects.toThrow('Invalid CAPTCHA settings')
  expect(document.querySelector('script[src*="aliyunCaptcha"]')).toBeNull()
})

it('shares script loading, isolates scenes and ignores late callbacks from a cancelled challenge', async () => {
  const { createCaptcha } = await import('../src/browser.js')
  vi.useFakeTimers()
  const fetchConfig = vi.fn(async (url: string) => Response.json({
    enabled: true,
    prefix: 'example',
    region: 'cn',
    sceneId: url.slice(1),
  }))
  vi.stubGlobal('fetch', fetchConfig)
  const start = vi.fn()
  const init = vi.fn<NonNullable<Window['initAliyunCaptcha']>>((options) => {
    options.getInstance({ startTracelessVerification: start })
  })
  window.initAliyunCaptcha = init
  const first = createCaptcha('/first')
  const second = createCaptcha('/second')
  const controller = new AbortController()
  first.warmup()
  const pending = first.challenge(controller.signal)
  await expect(second.challenge()).rejects.toThrow('already in progress')
  await vi.advanceTimersByTimeAsync(0)
  document.querySelector('script[src*="aliyunCaptcha"]')!.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(2200)
  expect(start).toHaveBeenCalledOnce()
  expect(fetchConfig).toHaveBeenCalledOnce()
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })

  const next = second.challenge()
  await vi.advanceTimersByTimeAsync(2200)
  expect(init.mock.calls.map(([options]) => options.SceneId)).toEqual(['first', 'second'])
  expect(document.querySelectorAll('script[src*="aliyunCaptcha"]')).toHaveLength(1)
  init.mock.calls[0]![0].success('late')
  const current = init.mock.calls[1]![0]
  current.fail()
  current.success('fresh')
  await expect(next).resolves.toBe('fresh')
})
