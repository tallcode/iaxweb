import type { CaptchaConfigResponse, CaptchaVerifier } from '@iaxweb/captcha/server'
import type { FastifyInstance, FastifyReply } from 'fastify'

export function registerCaptchaSettingsRoute(app: FastifyInstance, path: string, getCaptcha: () => CaptchaVerifier | undefined): void {
  app.get(path, async (_request, reply): Promise<CaptchaConfigResponse> => {
    reply.header('cache-control', 'no-store')
    const captcha = getCaptcha()
    if (!captcha)
      return { enabled: false }
    const { region, prefix, sceneId } = captcha.settings
    return { enabled: true, region, prefix, sceneId }
  })
}

export async function verifyCaptcha(reply: FastifyReply, captcha: CaptchaVerifier, captchaVerifyParam: string, rejectedMessage = '验证未通过'): Promise<boolean> {
  const result = await captcha.verify(captchaVerifyParam)
  switch (result.status) {
    case 'verified':
      return true
    case 'busy':
      reply.code(429).send({ message: '验证繁忙，请稍后重试' })
      break
    case 'rejected':
      reply.log.warn({ verifyCode: result.verifyCode, requestId: result.requestId }, 'CAPTCHA rejected')
      reply.code(403).send({ message: rejectedMessage })
      break
    case 'unavailable':
      reply.log.warn('CAPTCHA service unavailable')
      reply.code(503).send({ message: '暂时无法验证，请稍后重试' })
      break
  }
  return false
}
