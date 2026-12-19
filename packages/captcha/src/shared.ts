export interface CaptchaSettings {
  region: 'cn' | 'sgp'
  prefix: string
  sceneId: string
}

export type CaptchaConfigResponse = { enabled: false } | ({ enabled: true } & CaptchaSettings)
