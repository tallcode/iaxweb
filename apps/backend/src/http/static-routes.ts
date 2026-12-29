import type { RepeaterEvent, SiteLayout } from '@iaxweb/contracts'
import type { RepeaterInfo } from '@iaxweb/contracts/node'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { NodeDefinitions } from '../allmon3/types.js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import fastifyStatic from '@fastify/static'
import { formatRepeaterEventDate, REPEATER_CALLSIGNS, REPEATER_NOTES, REPEATER_PAGE_TITLE } from '@iaxweb/contracts'
import { listRepeaters, renderRepeaterListData, renderRepeaterPageData } from '@iaxweb/contracts/node'
import { GEOJSON_CACHE_CONTROL, IMMUTABLE_ASSET_OPTIONS } from './asset-cache.js'

interface StaticRoutesOptions {
  adminRoot: string
  isSpotPanelEnabled?: () => boolean
  nodeDefinitions: NodeDefinitions
  publicRoot: string
  publicCdnUrl?: string
  publicSiteUrl?: string
  repeaterEvents?: readonly RepeaterEvent[]
}

interface WildcardParams {
  '*': string
}

interface StaticDocument {
  content: string
  contentType: string
  etag: string
}

const REPEATER_PAGE = {
  path: '/repeaters',
  title: REPEATER_PAGE_TITLE,
  description: '查阅浙江省业余无线电联网中继台的呼号、下行频率、频差、亚音和模式，了解 FM 与 C4FM 使用说明及中继大事记。',
}

const PUBLIC_PAGES: ReadonlyArray<{
  path: string
  aliases: readonly string[]
  title: string
  description: string
}> = [
  {
    path: '/',
    aliases: ['/topology', '/topology/'],
    title: '浙江业余无线电中继台实时状态与在线收听',
    description: `实时查看浙江省业余无线电中继台(${REPEATER_CALLSIGNS.join('，')})的在线状态、连接拓扑、工作频率及发射状态，支持中继音频在线收听。`,
  },
  {
    path: '/map',
    aliases: ['/map/'],
    title: '浙江业余无线电中继台地图与覆盖预测',
    description: '在地图上查看浙江业余无线电中继台的位置、在线和发射状态。可切换 BR5AI、BR5BB、BR5AF 和 BR5AO 的预测覆盖图层，查看不同信号强度的分布。',
  },
  {
    path: '/stats',
    aliases: ['/stats/'],
    title: '浙江业余无线电中继台通联统计',
    description: '查看联网到杭州 Hub 期间的通联统计，包括最近 30 天及当天的每日语音条数和累计通联时长，以及最近 4 周的 24 小时活跃分布和按星期及小时划分的热力图。',
  },
]

const DOCUMENT_CACHE_CONTROL = 'public, max-age=0, must-revalidate'
const REQUEST_DOCUMENT_CACHE_CONTROL = 'private, max-age=0, must-revalidate'
const SEARCH_CRAWLER_USER_AGENT = /\b(?:Googlebot|Google-InspectionTool|Bingbot|Baiduspider|Sogou web spider|360Spider|DuckDuckBot|YandexBot|Applebot)\b/i

export async function registerStaticRoutes(app: FastifyInstance, options: StaticRoutesOptions): Promise<void> {
  await app.register(fastifyStatic, {
    root: options.publicRoot,
    serve: false,
    setHeaders(reply, path) {
      if (path.endsWith('.geojson'))
        reply.header('cache-control', GEOJSON_CACHE_CONTROL)
    },
  })

  // Resolve Vite's relative entry URLs from the site root, even on pages like /map/.
  function readPublicHtml(file: string): string {
    return readFileSync(join(options.publicRoot, file), 'utf8')
      .replace(/(\s(?:src|href)=["'])\.?\/assets\//g, (_, attr) => `${attr}${options.publicCdnUrl ?? ''}/assets/`)
  }

  const siteUrl = options.publicSiteUrl
  const mapAllPage = publicPageHandler(siteUrl, '/map_all', readPublicHtml('map_all.html'))
  app.get('/map_all', mapAllPage)
  app.get('/map_all/', mapAllPage)

  const publicIndex = readPublicHtml('index.html')
  const siteLayout: SiteLayout = JSON.parse(readFileSync(join(options.publicRoot, 'site-layout.json'), 'utf8'))
  const repeaters = listRepeaters(options.nodeDefinitions)
  const events = options.repeaterEvents ?? []
  const browserIndex = appendToHead(publicIndex, renderRepeaterPageData(repeaters, events))
  const crawlerHtml = appendToHead(renderRepeaterPage(repeaters, events, siteLayout), renderRepeaterListData(repeaters))
  function crawlerDirectory(path: string, description: string) {
    return publicPageHandler(siteUrl, path, replacePageMetadata(crawlerHtml, REPEATER_PAGE.title, description))
  }

  const repeaterHtml = replacePageMetadata(browserIndex, REPEATER_PAGE.title, REPEATER_PAGE.description)
  const repeaterPage = withCrawlerPage(
    publicPageHandler(siteUrl, REPEATER_PAGE.path, repeaterHtml),
    crawlerDirectory(REPEATER_PAGE.path, REPEATER_PAGE.description),
  )
  app.get(REPEATER_PAGE.path, repeaterPage)
  app.get(`${REPEATER_PAGE.path}/`, repeaterPage)

  for (const page of PUBLIC_PAGES) {
    const html = replacePageMetadata(browserIndex, page.title, page.description)
    const standardPage = publicPageHandler(siteUrl, page.path, html)
    const spotPage = page.path === '/' || page.path === '/map'
      ? publicPageHandler(siteUrl, page.path, appendToHead(html, '<meta name="ai-spots" content="enabled">'))
      : undefined
    const handler = (request: FastifyRequest, reply: FastifyReply) =>
      (spotPage && options.isSpotPanelEnabled?.() ? spotPage : standardPage)(request, reply)
    // Only the root gets the static directory. /topology always serves the live app.
    app.get(page.path, page.path === '/' && (repeaters.length > 0 || events.length > 0)
      ? withCrawlerPage(handler, crawlerDirectory(page.path, page.description))
      : handler)
    for (const alias of page.aliases)
      app.get(alias, handler)
  }

  app.get('/sitemap.xml', siteDocumentHandler(siteUrl, origin => origin ? sitemapDocument(origin) : undefined))
  app.get('/robots.txt', siteDocumentHandler(siteUrl, origin => origin
    ? createDocument(`User-agent: *\nSitemap: ${new URL('/sitemap.xml', origin).href}\n`, 'text/plain; charset=utf-8')
    : undefined))

  app.get<{ Params: WildcardParams }>('/assets/*', async (request, reply) =>
    reply.sendFile(`assets/${request.params['*']}`, options.publicRoot, IMMUTABLE_ASSET_OPTIONS))

  app.get<{ Params: WildcardParams }>('/admin/assets/*', async (request, reply) =>
    reply.sendFile(`assets/${request.params['*']}`, options.adminRoot, IMMUTABLE_ASSET_OPTIONS))

  const adminIndex = readFileSync(join(options.adminRoot, 'index.html'), 'utf8')
  const adminDocument = createDocument(adminIndex)
  const sendAdminIndex = (request: FastifyRequest, reply: FastifyReply) => sendDocument(request, reply, adminDocument)

  app.get('/admin', sendAdminIndex)
  app.get('/admin/', sendAdminIndex)
  app.get('/admin/*', sendAdminIndex)
}

function requestSiteUrl(request: FastifyRequest): string | undefined {
  const host = request.host
  if (!/^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/i.test(host))
    return undefined
  const forwardedProto = request.headers['x-forwarded-proto']
  const protocol = (Array.isArray(forwardedProto) ? forwardedProto.at(-1) : forwardedProto)?.split(',').at(-1)?.trim().toLowerCase()
  const scheme = protocol === 'https' || protocol === 'http' ? protocol : request.protocol
  return URL.parse(`${scheme}://${host}`)?.origin
}

function siteDocumentHandler(siteUrl: string | undefined, render: (origin: string | undefined) => StaticDocument | undefined) {
  const fixedDocument = siteUrl ? render(siteUrl) : undefined
  return (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
    if (fixedDocument)
      return sendDocument(request, reply, fixedDocument)

    const document = render(requestSiteUrl(request))
    if (!document)
      return reply.header('cache-control', 'no-store').code(400).send('Invalid request host')
    // Request-derived URLs must not be stored in shared caches.
    return sendDocument(request, reply, document, REQUEST_DOCUMENT_CACHE_CONTROL)
  }
}

function publicPageHandler(siteUrl: string | undefined, path: string, html: string) {
  return siteDocumentHandler(siteUrl, origin => createDocument(origin
    ? appendToHead(html, `<link rel="canonical" href="${escapeMarkup(new URL(path, origin).href)}">`)
    : html))
}

function withCrawlerPage(browserPage: ReturnType<typeof siteDocumentHandler>, crawlerPage: ReturnType<typeof siteDocumentHandler>) {
  return (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
    reply.header('vary', 'User-Agent')
    const userAgent = request.headers['user-agent'] ?? ''
    return (SEARCH_CRAWLER_USER_AGENT.test(userAgent) ? crawlerPage : browserPage)(request, reply)
  }
}

function sitemapDocument(origin: string): StaticDocument {
  return createDocument([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...[...PUBLIC_PAGES, REPEATER_PAGE].map(page => `  <url><loc>${escapeMarkup(new URL(page.path, origin).href)}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n'), 'application/xml; charset=utf-8')
}

function sendDocument(request: FastifyRequest, reply: FastifyReply, document: StaticDocument, cacheControl = DOCUMENT_CACHE_CONTROL): FastifyReply {
  reply.header('cache-control', cacheControl).header('etag', document.etag)
  if (matchesEtag(request.headers['if-none-match'], document.etag))
    return reply.code(304).send()
  return reply.type(document.contentType).send(document.content)
}

function createDocument(content: string, contentType = 'text/html; charset=utf-8'): StaticDocument {
  return { content, contentType, etag: createEtag(content) }
}

function createEtag(content: string): string {
  return `"${createHash('sha256').update(content).digest('base64url')}"`
}

function matchesEtag(value: string | undefined, etag: string): boolean {
  return value?.split(',').some(candidate => candidate.trim() === '*' || candidate.trim() === etag) ?? false
}

function replacePageMetadata(html: string, title: string, description: string): string {
  const cleaned = html.replace(/<title>[^<]*<\/title>/i, '').replace(/<meta\s+name="description"[^>]*>/i, '')
  return appendToHead(cleaned, `<title>${escapeMarkup(title)}</title>\n  <meta name="description" content="${escapeMarkup(description)}">`)
}

function appendToHead(html: string, markup: string): string {
  return html.replace('</head>', () => `  ${markup}\n  </head>`)
}

function escapeMarkup(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function renderRepeaterPage(repeaters: RepeaterInfo[], events: readonly RepeaterEvent[], siteLayout: SiteLayout): string {
  const items = repeaters.map(({ name, frequency, offset, tone, modes }) => `      <li>
        <a class="repeater-card" href="/topology">
          <div class="repeater-identity">
            <h2 class="repeater-name">${escapeMarkup(name)}</h2>
            <ul class="repeater-modes" role="list" aria-label="模式">
              ${(modes.length ? modes : ['未配置']).map(mode => `<li class="repeater-mode" data-mode="${escapeMarkup(mode)}">${escapeMarkup(mode)}</li>`).join('\n              ')}
            </ul>
          </div>
          <dl class="repeater-details">
            <div class="repeater-frequency">
              <dt>下行频率</dt>
              <dd>${escapeMarkup(frequency)}</dd>
            </div>
            <div>
              <dt>频差</dt>
              <dd>${escapeMarkup(offset)}</dd>
            </div>
            <div>
              <dt>亚音</dt>
              <dd>${escapeMarkup(tone)}</dd>
            </div>
          </dl>
        </a>
      </li>`).join('\n')
  const directory = items
    ? `<ul class="repeater-list" role="list">
${items}
    </ul>
    <p class="repeater-note">${REPEATER_NOTES.map(note => `* ${escapeMarkup(note)}`).join('<br>\n')}</p>`
    : '<p class="repeater-empty">暂无中继台资料</p>'
  const timeline = events.length
    ? `<section class="repeater-timeline" aria-labelledby="repeater-timeline-title">
      <h2 id="repeater-timeline-title">中继大事记</h2>
      <ol class="repeater-timeline-list" role="list">
${events.map(event => `        <li class="repeater-timeline-event">
          <time datetime="${escapeMarkup(event.date)}">${escapeMarkup(formatRepeaterEventDate(event.date))}</time>
          <p>${escapeMarkup(event.description)}</p>
        </li>`).join('\n')}
      </ol>
    </section>`
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b1017">
  <style>
${siteLayout.styles}
  </style>
</head>
<body>
  ${siteLayout.header}
  <main class="repeaters">
    <header class="page-heading">
      <h1>${REPEATER_PAGE.title}</h1>
    </header>
    ${directory}
    ${timeline}
  </main>
  ${siteLayout.footer}
</body>
</html>
`
}
