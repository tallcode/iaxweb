import type { CaptchaSettings } from './shared.js'
import Captcha, { VerifyIntelligentCaptchaRequest } from '@alicloud/captcha20230305'
import { $OpenApiUtil } from '@alicloud/openapi-core'

export type { CaptchaConfigResponse, CaptchaSettings } from './shared.js'

export interface CaptchaConfig extends CaptchaSettings {
  accessKeyId: string
  accessKeySecret: string
}

export type CaptchaVerification
  = | { status: 'verified' | 'busy' | 'unavailable' }
    | { status: 'rejected', verifyCode?: string | undefined, requestId?: string | undefined }

export interface CaptchaVerifier {
  readonly settings: Readonly<CaptchaSettings>
  verify: (captchaVerifyParam: string) => Promise<CaptchaVerification>
}

export function createCaptchaVerifier(config: CaptchaConfig): CaptchaVerifier {
  const { region, prefix, sceneId } = config
  const CaptchaClient = Captcha.default
  const client = new CaptchaClient(new $OpenApiUtil.Config({
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    endpoint: region === 'cn' ? 'captcha.cn-shanghai.aliyuncs.com' : 'captcha.ap-southeast-1.aliyuncs.com',
    connectTimeout: 3000,
    readTimeout: 5000,
  }))
  let pending = 0

  return {
    settings: Object.freeze({ region, prefix, sceneId }),
    async verify(captchaVerifyParam) {
      if (pending >= 16)
        return { status: 'busy' }
      pending++
      try {
        const { body } = await client.verifyIntelligentCaptcha(new VerifyIntelligentCaptchaRequest({ sceneId, captchaVerifyParam }))
        // T002 (automatic fallback) and T005 (test mode) can also report true.
        if (body?.success === true && body.result?.verifyResult === true && body.result.verifyCode === 'T001')
          return { status: 'verified' }
        return { status: 'rejected', verifyCode: body?.result?.verifyCode, requestId: body?.requestId }
      }
      catch {
        // SDK errors can include signed request details.
        return { status: 'unavailable' }
      }
      finally {
        pending--
      }
    },
  }
}
