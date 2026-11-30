import { readFileSync } from 'node:fs'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { SiteFooter, SiteHeader } from '../src/components/site-layout.js'

export interface SiteLayout {
  header: string
  footer: string
  styles: string
}

export async function buildSiteLayout(): Promise<SiteLayout> {
  const [header, footer] = await Promise.all([
    renderToString(h(SiteHeader)),
    renderToString(h(SiteFooter)),
  ])
  const siteStyles = readFileSync(new URL('../src/site-layout.css', import.meta.url), 'utf8').trim()
  const repeaterStyles = readFileSync(new URL('../src/pages/RepeatersPage.css', import.meta.url), 'utf8').trim()
  const styles = `${siteStyles}\n${repeaterStyles}`
  return { header, footer, styles }
}
