import type { CaptchaConfigResponse, CaptchaSettings } from './shared.js'

interface CaptchaInstance {
  startTracelessVerification: () => void
}

interface CaptchaOptions {
  SceneId: string
  mode: 'popup'
  element: string
  delayBeforeSuccess: boolean
  getInstance: (instance: CaptchaInstance) => void
  success: (param: string) => void
  fail: () => void
  onError: () => void
  onClose: (reason: string) => void
}

declare global {
  interface Window {
    AliyunCaptchaConfig?: Pick<CaptchaSettings, 'region' | 'prefix'>
    initAliyunCaptcha?: (options: CaptchaOptions) => void
  }
}

type Challenge = (signal: AbortSignal) => Promise<string>
let loading: Promise<void> | undefined

// The SDK uses a single popup and one global region/prefix per document.
let active: AbortSignal | undefined
let prepared: {
  url: string
  settings: Promise<CaptchaConfigResponse>
  ready: Promise<Challenge | undefined>
} | undefined

async function loadScript({ region, prefix }: CaptchaSettings): Promise<void> {
  if (loading) {
    if (window.AliyunCaptchaConfig?.region !== region || window.AliyunCaptchaConfig.prefix !== prefix)
      throw new Error('CAPTCHA instances on the same page must share a region and prefix')
    return loading
  }
  window.AliyunCaptchaConfig = { region, prefix }
  const script = document.createElement('script')
  script.src = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
  loading = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(fail, 12_000)
    function fail() {
      clearTimeout(timer)
      script.remove()
      loading = undefined
      reject(new Error('CAPTCHA script unavailable'))
    }
    script.onerror = fail
    script.onload = () => {
      clearTimeout(timer)
      if (window.initAliyunCaptcha)
        resolve()
      else
        fail()
    }
    document.head.append(script)
  })
  return loading
}

async function loadSettings(url: string): Promise<CaptchaConfigResponse> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
  if (!response.ok)
    throw new Error('Cannot load CAPTCHA settings')
  const config = await response.json() as CaptchaConfigResponse
  if (config.enabled === false)
    return config
  if (config.enabled !== true || !config.sceneId || !config.prefix || !['cn', 'sgp'].includes(config.region))
    throw new Error('Invalid CAPTCHA settings')
  return config
}

async function prepare(config: CaptchaSettings): Promise<Challenge> {
  await loadScript(config)
  if (!document.getElementById('iaxweb-captcha')) {
    const host = document.createElement('div')
    host.id = 'iaxweb-captcha'
    document.body.append(host)
  }
  return initialize(config.sceneId)
}

async function initialize(sceneId: string): Promise<Challenge> {
  // Allow the SDK to collect interaction data before starting a silent check.
  const readyAt = performance.now() + 2100
  let complete: ((param?: string, dismissed?: boolean) => void) | undefined
  let failed = false
  const instance = await new Promise<CaptchaInstance>((resolve, reject) => {
    const timer = setTimeout(fail, 15_000)
    function fail() {
      failed = true
      clearTimeout(timer)
      complete?.()
      reject(new Error('CAPTCHA initialization failed'))
    }

    window.initAliyunCaptcha!({
      SceneId: sceneId,
      mode: 'popup',
      element: '#iaxweb-captcha',
      delayBeforeSuccess: false,
      success: param => complete?.(param),
      // A failed silent check can open the secondary challenge. The SDK
      // handles retries until success, dismissal, or timeout.
      fail() {},
      onError: fail,
      onClose: (reason) => {
        if (reason === 'userDismiss')
          complete?.(undefined, true)
      },
      getInstance(value) {
        clearTimeout(timer)
        resolve(value)
      },
    })
  })

  return signal => new Promise<string>((resolve, reject) => {
    signal.throwIfAborted()
    if (failed)
      throw new Error('CAPTCHA unavailable')

    function cancel() {
      complete?.()
    }

    const timeout = setTimeout(cancel, 90_000)
    const start = setTimeout(() => {
      try {
        instance.startTracelessVerification()
      }
      catch {
        cancel()
      }
    }, Math.max(0, readyAt - performance.now()))
    signal.addEventListener('abort', cancel, { once: true })
    complete = (param, dismissed) => {
      complete = undefined
      clearTimeout(timeout)
      clearTimeout(start)
      signal.removeEventListener('abort', cancel)
      if (param)
        resolve(param)
      else if (signal.aborted)
        reject(signal.reason)
      else if (dismissed)
        reject(new DOMException('Verification dismissed', 'AbortError'))
      else
        reject(new Error('CAPTCHA not completed'))
    }
  })
}

function prepareFor(url: string) {
  if (prepared?.url === url)
    return prepared

  // Never initialize a second scene while an earlier warmup is still running.
  const previous = prepared?.ready
  const settings = previous ? previous.catch(() => {}).then(() => loadSettings(url)) : loadSettings(url)
  const ready = settings.then(config => config.enabled ? prepare(config) : undefined)
  prepared = { url, settings, ready }
  void ready.catch(() => {
    if (prepared?.ready === ready)
      prepared = undefined
  })
  return prepared
}

function waitForChallenge(url: string, signal: AbortSignal, onRequired?: () => void) {
  // A cancelled caller must not cancel shared script loading or initialization.
  const { settings, ready } = prepareFor(url)
  return new Promise<Challenge | undefined>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void settings.then((config) => {
      signal.throwIfAborted()
      if (config.enabled)
        onRequired?.()
      return ready
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** Bind a feature's settings endpoint. Only the feature's server can accept the result. */
export function createCaptcha(configUrl: string) {
  function warmup(): void {
    if (!active && !prepared)
      void prepareFor(configUrl)
  }

  /** Notify the caller only when a challenge is required, even if the SDK is still loading. */
  async function challenge(signal: AbortSignal = new AbortController().signal, onRequired?: () => void): Promise<string | undefined> {
    signal.throwIfAborted()
    if (active && !active.aborted)
      throw new Error('CAPTCHA verification already in progress')
    active = signal
    try {
      const run = await waitForChallenge(configUrl, signal, onRequired)
      signal.throwIfAborted()
      if (!run)
        return undefined
      // Each attempt gets fresh callbacks and a single-use verification parameter.
      prepared = undefined
      return await run(signal)
    }
    finally {
      if (active === signal)
        active = undefined
    }
  }

  return { warmup, challenge }
}
