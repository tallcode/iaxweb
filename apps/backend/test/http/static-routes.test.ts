import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib'
import fastifyCompress from '@fastify/compress'
import { parseRepeaterList } from '@iaxweb/contracts'
import { parseNodeDefinitionsConfig } from '@iaxweb/contracts/node'
import Fastify from 'fastify'
import { buildSiteLayout } from '../../../public/build/site-layout.js'
import { registerCoverageRoutes } from '../../src/http/coverage-routes.js'
import { registerStaticRoutes } from '../../src/http/static-routes.js'

test('sets separate browser and CDN lifetimes and revalidates coverage by gzip content', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-coverage-'))
  context.after(() => rmSync(directory, { force: true, recursive: true }))
  const file = join(directory, 'BR5AI.geojson.gz')
  writeFileSync(file, gzipSync('{"features":[]}'))
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCompress)
  await app.register(registerCoverageRoutes, { directory })

  const url = '/assets/coverage/BR5AI.geojson'
  const headers = { 'accept-encoding': 'gzip' }
  const first = await app.inject({ headers, url })
  assert.equal(first.statusCode, 200)
  assert.equal(first.headers['cache-control'], 'public, max-age=604800, s-maxage=31536000, no-transform')
  assert.equal(first.headers['content-encoding'], 'gzip')
  assert.ok(first.headers.etag)

  const conditional = { ...headers, 'if-none-match': first.headers.etag }
  const unchanged = await app.inject({ headers: conditional, url })
  assert.equal(unchanged.statusCode, 304)
  assert.equal(unchanged.headers['cache-control'], first.headers['cache-control'])
  assert.equal(unchanged.headers.etag, first.headers.etag)
  assert.equal(unchanged.body, '')

  writeFileSync(file, gzipSync('{"features":[{}]}'))
  const updated = await app.inject({ headers: conditional, url })
  assert.equal(updated.statusCode, 200)
  assert.notEqual(updated.headers.etag, first.headers.etag)
  const missing = await app.inject({ headers, url: '/assets/coverage/MISSING.geojson' })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.headers['cache-control'], 'no-store')
})

test('serves both Fastify-hosted SPAs and keeps their assets isolated', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-fastify-static-'))
  context.after(() => rmSync(directory, { force: true, recursive: true }))
  const publicRoot = join(directory, 'public')
  const adminRoot = join(directory, 'admin')
  mkdirSync(join(publicRoot, 'assets'), { recursive: true })
  mkdirSync(join(adminRoot, 'assets'), { recursive: true })
  const publicTemplate = '<html><head><title>默认标题</title><meta name="description" content="默认描述"><script type="module" src="./assets/app.js"></script><link rel="stylesheet" href="./assets/app.css"></head><body>public app</body></html>'
  const siteLayout = await buildSiteLayout()
  writeFileSync(join(publicRoot, 'index.html'), publicTemplate)
  writeFileSync(join(publicRoot, 'map_all.html'), '<html><head><script type="module" src="./assets/map_all.js"></script></head><body>standalone map</body></html>')
  writeFileSync(join(publicRoot, 'site-layout.json'), JSON.stringify(siteLayout))
  writeFileSync(join(adminRoot, 'index.html'), 'admin app')
  writeFileSync(join(publicRoot, 'assets', 'app.js'), 'public asset')
  writeFileSync(join(publicRoot, 'assets', 'zhejiang.geojson'), '{"features":[]}')
  writeFileSync(join(adminRoot, 'assets', 'app.js'), 'admin asset')

  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCompress)
  const events = [
    { date: '2026-05-04', description: 'BR5AI & BR5BB <首次互联>' },
    { date: '2025-06-28', description: 'BR5AI 中继正式启用。' },
  ]
  let spotsEnabled = true
  await app.register(registerStaticRoutes, {
    adminRoot,
    isSpotPanelEnabled: () => spotsEnabled,
    nodeDefinitions: parseNodeDefinitionsConfig(`{
      "1900": { "NAME": "浙江 HUB", "TYPE": "HUB" },
      "1901": { "FREQ": "145.400MHz/-0.6MHz/TSQ88.5Hz", "MODE": ["FM", "C4FM"], "NAME": "BR5AI", "TYPE": "REPEATER" },
      "1902": { "NAME": "Temporary repeater", "TEMPORARY": true, "TYPE": "REPEATER" },
      "1903": { "FREQ": "145.520MHz/-0.6MHz/TSQ88.5Hz", "MODE": ["FM"], "NAME": "BR5AD", "TYPE": "REPEATER" },
      "1905": { "TYPE": "REPEATER" },
      "1600": { "NAME": "宁波 HUB", "TYPE": "HUB" },
      "1601": { "NAME": " BR5BB ", "TYPE": "REPEATER" },
      "1602": { "FREQ": "145.480MHz//TSQ107.2Hz", "NAME": "BR5BB </script> $&", "TYPE": "REPEATER" },
      "1801": { "NAME": "BR5AF", "TYPE": "REPEATER" },
      "1802": { "NAME": "BR5AO", "TYPE": "REPEATER" },
      "1803": { "MODE": ["FM"], "NAME": "BR5AR", "TYPE": "REPEATER" }
    }`),
    publicRoot,
    publicCdnUrl: 'https://cdn.example.test',
    publicSiteUrl: 'https://radio.example.test',
    repeaterEvents: events,
  })

  const publicResponse = await app.inject('/')
  const publicIndex = publicResponse.body
  const crawlerList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    'name': '浙江省业余无线电联网中继列表',
    'itemListElement': [
      ['BR5AI', '145.400 MHz', '-0.6 MHz', 'TSQ 88.5 Hz'],
      ['BR5AD', '145.520 MHz', '-0.6 MHz', 'TSQ 88.5 Hz'],
      ['节点 1905', '未配置', '未配置', '未配置'],
      ['BR5BB', '未配置', '未配置', '未配置'],
      ['BR5BB </script> $&', '145.480 MHz', '未配置', 'TSQ 107.2 Hz'],
      ['BR5AF', '未配置', '未配置', '未配置'],
      ['BR5AO', '未配置', '未配置', '未配置'],
      ['BR5AR', '未配置', '未配置', '未配置'],
    ].map(([name, frequency, offset, tone]) => {
      const modes = name === 'BR5AI' ? ['FM', 'C4FM'] : name === 'BR5AD' || name === 'BR5AR' ? ['FM'] : []
      return {
        '@type': 'Place',
        'name': name,
        'description': `频率 ${frequency}，频差 ${offset}，亚音 ${tone}，模式 ${modes.join('/') || '未配置'}`,
        'additionalProperty': [
          { '@type': 'PropertyValue', 'propertyID': 'frequency', 'name': '工作频率', 'value': frequency },
          { '@type': 'PropertyValue', 'propertyID': 'offset', 'name': '频差', 'value': offset },
          { '@type': 'PropertyValue', 'propertyID': 'tone', 'name': '亚音', 'value': tone },
          { '@type': 'PropertyValue', 'propertyID': 'mode', 'name': '模式', 'value': modes },
        ],
      }
    }),
  }
  assert.equal(publicIndex.split('</head>')[1], publicTemplate.split('</head>')[1])
  assert.ok(publicIndex.includes('src="https://cdn.example.test/assets/app.js"'))
  assert.ok(publicIndex.includes('href="https://cdn.example.test/assets/app.css"'))
  assert.equal(publicResponse.headers['cache-control'], 'public, max-age=0, must-revalidate')
  assert.ok(publicResponse.headers.etag)
  const notModified = await app.inject({
    headers: { 'if-none-match': publicResponse.headers.etag },
    url: '/',
  })
  assert.equal(notModified.statusCode, 304)
  assert.equal(notModified.body, '')
  const spotMeta = '<meta name="ai-spots" content="enabled">'
  assert.ok(publicIndex.includes(spotMeta))
  assert.ok((await app.inject('/map/')).body.includes(spotMeta))
  for (const url of ['/map_all', '/map_all/']) {
    const map = await app.inject(url)
    assert.equal(map.statusCode, 200)
    assert.ok(map.body.includes('src="https://cdn.example.test/assets/map_all.js"'))
    assert.ok(!map.body.includes(spotMeta))
    assert.ok(!map.body.includes('BR5AI'))
  }
  assert.ok(!(await app.inject('/stats')).body.includes(spotMeta))
  spotsEnabled = false
  const withoutSpots = await app.inject({ headers: { 'if-none-match': publicResponse.headers.etag }, url: '/' })
  assert.equal(withoutSpots.statusCode, 200)
  assert.ok(!withoutSpots.body.includes(spotMeta))
  spotsEnabled = true
  const crawlerHeaders = { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }
  const crawlerResponse = await app.inject({
    headers: { ...crawlerHeaders, 'if-none-match': publicResponse.headers.etag },
    url: '/',
  })
  assert.equal(crawlerResponse.statusCode, 200)
  assert.notEqual(crawlerResponse.headers.etag, publicResponse.headers.etag)
  assert.match(String(publicResponse.headers.vary), /\buser-agent\b/i)
  assert.match(String(crawlerResponse.headers.vary), /\buser-agent\b/i)
  assert.ok(crawlerResponse.body.includes('<link rel="canonical" href="https://radio.example.test/">'))
  const crawlerMetadata = /<script type="application\/ld\+json" id="repeater-list-data">([^<]*)<\/script>/.exec(crawlerResponse.body)?.[1]
  assert.ok(crawlerMetadata)
  assert.deepEqual(JSON.parse(crawlerMetadata), crawlerList)
  assert.match(crawlerResponse.body, /<title>浙江省业余无线电联网中继列表<\/title>/)
  const crawlerBody = crawlerResponse.body.split('</head>')[1]!
  assert.match(crawlerBody, /<h1>浙江省业余无线电联网中继列表<\/h1>/)
  assert.match(crawlerResponse.body, /<style>[\s\S]*\.repeater-card\s*\{/)
  assert.ok(crawlerResponse.body.includes(siteLayout.styles))
  assert.ok(crawlerBody.includes(siteLayout.header))
  assert.ok(crawlerBody.includes(siteLayout.footer))
  const navigation = /<nav\b[^>]*>([\s\S]*?)<\/nav>/.exec(crawlerBody)?.[1]
  assert.ok(navigation)
  assert.deepEqual([...navigation.matchAll(/href="([^"]+)"/g)].map(link => link[1]), ['/topology', '/map', '/stats'])
  const repeaterCards = [...crawlerBody.matchAll(/<a class="repeater-card" href="([^"]+)">\s*<div class="repeater-identity">\s*<h2 class="repeater-name">([^<]+)<\/h2>/g)]
  const repeaterNames = repeaterCards.map(match => match[2])
  assert.deepEqual(repeaterNames, ['BR5AI', 'BR5AD', '节点 1905', 'BR5BB', 'BR5BB &lt;/script&gt; $&amp;', 'BR5AF', 'BR5AO', 'BR5AR'])
  assert.ok(repeaterCards.every(match => match[1] === '/topology'))
  assert.match(crawlerBody, /<footer class="site-footer">\s*<a href="https:\/\/beian\.miit\.gov\.cn\/"[^>]*>浙ICP备20025327号-6<\/a>/)
  assert.match(crawlerBody, /<dt>下行频率<\/dt>\s*<dd>145\.400 MHz<\/dd>/)
  assert.match(crawlerBody, /<dt>频差<\/dt>\s*<dd>-0\.6 MHz<\/dd>/)
  assert.match(crawlerBody, /<dt>亚音<\/dt>\s*<dd>TSQ 88\.5 Hz<\/dd>/)
  assert.ok(crawlerBody.includes('data-mode="FM">FM</li>'))
  assert.ok(crawlerBody.includes('data-mode="C4FM">C4FM</li>'))
  assert.ok(crawlerBody.includes('上行频率（用户电台发射频率）= 下行频率 + 表中频差'))
  assert.ok(crawlerBody.includes('TSQ 表示 FM 收发均需启用亚音（CTCSS）'))
  assert.ok(crawlerBody.includes('用 FM 接收 C4FM/FM 双模式中继时'))
  assert.ok(crawlerBody.includes('中继大事记'))
  assert.ok(crawlerBody.includes('<time datetime="2026-05-04">2026年05月04日</time>'))
  assert.ok(crawlerBody.includes('BR5AI &amp; BR5BB &lt;首次互联&gt;'))
  assert.ok(crawlerBody.indexOf('2025年06月28日') > crawlerBody.indexOf('2026年05月04日'))
  assert.ok(!crawlerBody.includes('浙江 HUB'))
  assert.ok(!crawlerBody.includes('public app'))
  assert.ok(!crawlerBody.includes('<script'))
  const repeaterPage = await app.inject('/repeaters')
  assert.equal(repeaterPage.statusCode, 200)
  assert.ok(repeaterPage.body.includes('<link rel="canonical" href="https://radio.example.test/repeaters">'))
  const repeaterMetadata = /<script type="application\/ld\+json" id="repeater-list-data">([^<]*)<\/script>/.exec(repeaterPage.body)?.[1]
  assert.ok(repeaterMetadata)
  assert.ok(repeaterPage.body.indexOf(repeaterMetadata) < repeaterPage.body.indexOf('</head>'))
  const repeaterList = parseRepeaterList(repeaterMetadata)
  assert.ok(repeaterList)
  assert.deepEqual(repeaterList.itemListElement.map(repeater => [
    repeater.name,
    repeater.additionalProperty.find(property => property.propertyID === 'mode')?.value,
  ]), [
    ['BR5AI', ['FM', 'C4FM']],
    ['BR5AD', ['FM']],
    ['节点 1905', []],
    ['BR5BB', []],
    ['BR5BB </script> $&', []],
    ['BR5AF', []],
    ['BR5AO', []],
    ['BR5AR', ['FM']],
  ])
  const repeaterEvents = /<script type="application\/json" id="repeater-events-data">([^<]*)<\/script>/.exec(repeaterPage.body)?.[1]
  assert.ok(repeaterEvents)
  assert.deepEqual(JSON.parse(repeaterEvents), events)
  assert.equal(repeaterPage.body.split('</head>')[1], publicTemplate.split('</head>')[1])
  assert.match(repeaterPage.body, /<script type="module" src="\/assets\/app\.js"><\/script>/)
  assert.doesNotMatch(crawlerResponse.body, /<script type="module"/)
  assert.equal((await app.inject('/api/repeaters')).statusCode, 404)
  assert.notEqual(repeaterPage.headers.etag, crawlerResponse.headers.etag)
  assert.match(String(repeaterPage.headers.vary), /\buser-agent\b/i)
  for (const url of ['/repeaters', '/repeaters/']) {
    const directory = await app.inject({ headers: crawlerHeaders, url })
    assert.ok(directory.body.includes('<link rel="canonical" href="https://radio.example.test/repeaters">'))
    assert.equal(directory.body.split('</head>')[1], crawlerBody)
    assert.doesNotMatch(directory.body, /<script type="module"/)
  }
  const crawlerNotModified = await app.inject({
    headers: { ...crawlerHeaders, 'if-none-match': crawlerResponse.headers.etag },
    url: '/',
  })
  assert.equal(crawlerNotModified.statusCode, 304)
  assert.match(String(crawlerNotModified.headers.vary), /\buser-agent\b/i)
  const sitemap = await app.inject({ headers: { host: 'alias.example.test' }, url: '/sitemap.xml' })
  assert.equal(sitemap.statusCode, 200)
  assert.match(String(sitemap.headers['content-type']), /^application\/xml/)
  assert.deepEqual([...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(entry => entry[1]), [
    'https://radio.example.test/',
    'https://radio.example.test/map',
    'https://radio.example.test/stats',
    'https://radio.example.test/repeaters',
  ])
  assert.equal((await app.inject('/robots.txt')).body, 'User-agent: *\nSitemap: https://radio.example.test/sitemap.xml\n')
  for (const [route, canonical, title] of [
    ['/', '/', '浙江业余无线电中继台实时状态与在线收听'],
    ['/topology', '/', '浙江业余无线电中继台实时状态与在线收听'],
    ['/topology/', '/', '浙江业余无线电中继台实时状态与在线收听'],
    ['/map', '/map', '浙江业余无线电中继台地图与覆盖预测'],
    ['/map/', '/map', '浙江业余无线电中继台地图与覆盖预测'],
    ['/stats', '/stats', '浙江业余无线电中继台通联统计'],
    ['/stats/', '/stats', '浙江业余无线电中继台通联统计'],
  ] as const) {
    const response = await app.inject(route)
    if (route !== '/') {
      const crawler = await app.inject({ headers: crawlerHeaders, url: route })
      assert.equal(crawler.body, response.body)
      assert.equal(crawler.headers.etag, response.headers.etag)
      assert.doesNotMatch(String(crawler.headers.vary), /\buser-agent\b/i)
    }
    assert.ok(response.body.includes(`<link rel="canonical" href="https://radio.example.test${canonical}">`))
    assert.deepEqual([...response.body.matchAll(/<title>([^<]+)<\/title>/g)].map(entry => entry[1]), [title])
    assert.equal([...response.body.matchAll(/name="description"/g)].length, 1)
    assert.ok(!response.body.includes('默认描述'))
    assert.ok(response.body.includes(`<script type="application/ld+json" id="repeater-list-data">${repeaterMetadata}</script>`))
    assert.ok(response.body.includes(`<script type="application/json" id="repeater-events-data">${repeaterEvents}</script>`))
    assert.equal(response.body.split('</head>')[1], publicTemplate.split('</head>')[1])
  }
  assert.equal((await app.inject('/admin/reviews/one')).body, 'admin app')
  const baseMap = await app.inject('/assets/zhejiang.geojson')
  assert.equal(baseMap.headers['cache-control'], 'public, max-age=604800, s-maxage=31536000')
  assert.ok(baseMap.headers.etag)
  const publicAsset = await app.inject('/assets/app.js')
  assert.equal(publicAsset.body, 'public asset')
  assert.equal(publicAsset.headers['cache-control'], 'public, max-age=31536000, immutable')
  const compressedPublicAsset = await app.inject({
    headers: { 'accept-encoding': 'gzip' },
    url: '/assets/app.js',
  })
  assert.equal(compressedPublicAsset.headers['content-encoding'], 'gzip')
  assert.equal(compressedPublicAsset.headers.vary, 'accept-encoding')
  assert.equal(gunzipSync(compressedPublicAsset.rawPayload).toString(), 'public asset')
  const brotliPublicAsset = await app.inject({
    headers: { 'accept-encoding': 'br' },
    url: '/assets/app.js',
  })
  assert.equal(brotliPublicAsset.headers['content-encoding'], 'br')
  assert.equal(brotliDecompressSync(brotliPublicAsset.rawPayload).toString(), 'public asset')
  const adminAsset = await app.inject('/admin/assets/app.js')
  assert.equal(adminAsset.body, 'admin asset')
  assert.equal(adminAsset.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal((await app.inject('/missing')).statusCode, 404)

  const inferred = Fastify()
  context.after(() => inferred.close())
  await inferred.register(registerStaticRoutes, { adminRoot, nodeDefinitions: {}, publicRoot })
  const localPage = await inferred.inject('/map/')
  assert.ok(localPage.body.includes('src="/assets/app.js"'))
  assert.ok(localPage.body.includes('href="/assets/app.css"'))
  const direct = await inferred.inject({ headers: { host: 'localhost:8059' }, url: '/sitemap.xml' })
  assert.ok(direct.body.includes('<loc>http://localhost:8059/</loc>'))

  const headers = { 'host': 'radio.example.test', 'x-forwarded-proto': 'https' }
  const proxied = await inferred.inject({ headers, url: '/sitemap.xml' })
  assert.ok(proxied.body.includes('<loc>https://radio.example.test/map</loc>'))
  assert.equal(proxied.headers['cache-control'], 'private, max-age=0, must-revalidate')
  assert.notEqual(proxied.headers.etag, direct.headers.etag)
  assert.ok((await inferred.inject({ headers, url: '/topology' })).body.includes('href="https://radio.example.test/"'))
  const emptyRepeaterPage = await inferred.inject({ headers, url: '/repeaters' })
  assert.match(emptyRepeaterPage.body, /id="repeater-list-data">[^<]*"itemListElement":\[\]/)
  assert.match(emptyRepeaterPage.body, /id="repeater-events-data">\[\]<\/script>/)
  assert.ok(emptyRepeaterPage.body.includes('href="https://radio.example.test/repeaters"'))
  const emptyDirectory = await inferred.inject({ headers: crawlerHeaders, url: '/repeaters' })
  assert.ok(emptyDirectory.body.includes('暂无中继台资料'))
  assert.ok(!emptyDirectory.body.includes('<section class="repeater-timeline"'))
  assert.ok((await inferred.inject({ headers, url: '/robots.txt' })).body.includes('Sitemap: https://radio.example.test/sitemap.xml'))
})
