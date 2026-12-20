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

it('skips the required callback and SDK for disabled or invalid settings', async () => {
  const { createCaptcha } = await import('../src/browser.js')
  const onRequired = vi.fn()
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ enabled: false }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ enabled: true, region: 'cn', prefix: 'example' })))
  await expect(createCaptcha('/disabled').challenge(undefined, onRequired)).resolves.toBeUndefined()
  await expect(createCaptcha('/invalid').challenge(undefined, onRequired)).rejects.toThrow('Invalid CAPTCHA settings')
  await expect(createCaptcha('/missing-scene').challenge(undefined, onRequired)).rejects.toThrow('Invalid CAPTCHA settings')
  expect(onRequired).not.toHaveBeenCalled()
  expect(document.querySelector('script[src*="aliyunCaptcha"]')).toBeNull()
})

it('checks for changes after warmup without waiting for a disabled SDK or caching the disabled state', async () => {
  const { createCaptcha } = await import('../src/browser.js')
  vi.useFakeTimers()
  const settings = { enabled: true, prefix: 'example', region: 'cn', sceneId: 'scene' }
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json(settings))
    .mockResolvedValueOnce(Response.json({ enabled: false }))
    .mockResolvedValueOnce(Response.json(settings)))
  const onRequired = vi.fn()
  window.initAliyunCaptcha = options => options.getInstance({ startTracelessVerification: () => options.success('fresh') })
  const captcha = createCaptcha('/captcha')
  captcha.warmup()
  await vi.advanceTimersByTimeAsync(0)
  const script = document.querySelector('script[src*="aliyunCaptcha"]')!
  await expect(captcha.challenge(undefined, onRequired)).resolves.toBeUndefined()
  expect(onRequired).not.toHaveBeenCalled()
  const pending = captcha.challenge(undefined, onRequired)
  script.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(2200)
  await expect(pending).resolves.toBe('fresh')
  expect(onRequired).toHaveBeenCalledOnce()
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
  const onRequired = vi.fn()
  first.warmup()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetchConfig).toHaveBeenCalledOnce()
  expect(start).not.toHaveBeenCalled()
  const pending = first.challenge(controller.signal, onRequired)
  await expect(second.challenge()).rejects.toThrow('already in progress')
  await vi.advanceTimersByTimeAsync(0)
  expect(onRequired).toHaveBeenCalledOnce()
  expect(init).not.toHaveBeenCalled()
  document.querySelector('script[src*="aliyunCaptcha"]')!.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(2200)
  expect(start).toHaveBeenCalledOnce()
  expect(fetchConfig).toHaveBeenCalledTimes(2)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(onRequired).toHaveBeenCalledOnce()

  const next = second.challenge(undefined, onRequired)
  expect(onRequired).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(2200)
  expect(onRequired).toHaveBeenCalledTimes(2)
  expect(init.mock.calls.map(([options]) => options.SceneId)).toEqual(['first', 'second'])
  expect(document.querySelectorAll('script[src*="aliyunCaptcha"]')).toHaveLength(1)
  init.mock.calls[0]![0].success('late')
  const current = init.mock.calls[1]![0]
  current.fail()
  current.success('fresh')
  await expect(next).resolves.toBe('fresh')
  second.warmup()
  await vi.advanceTimersByTimeAsync(0)
  expect(init).toHaveBeenCalledTimes(3)
  expect(onRequired).toHaveBeenCalledTimes(2)
})
