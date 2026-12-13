import type { SlotsType, VNode } from 'vue'
import { defineComponent, h } from 'vue'

interface NavigationLink {
  href: string
  label: string
}

const navigationLinks: readonly NavigationLink[] = [
  { href: '/topology', label: '拓扑图' },
  { href: '/map', label: '地图' },
  { href: '/stats', label: '统计' },
  { href: '/repeaters', label: '中继列表' },
]

export const SiteHeader = defineComponent({
  name: 'SiteHeader',
  slots: Object as SlotsType<{
    summary?: () => VNode[]
    link?: (link: NavigationLink) => VNode[]
    legend?: () => VNode[]
  }>,
  setup(_props, { slots }) {
    return () => h('header', { class: 'map-header' }, [
      ...(slots.summary?.() ?? []),
      h('nav', { 'class': 'page-nav', 'aria-label': '页面导航' }, navigationLinks.flatMap(link =>
        slots.link?.(link) ?? h('a', { href: link.href }, link.label))),
      ...(slots.legend?.() ?? []),
    ])
  },
})

export const SiteFooter = defineComponent({
  name: 'SiteFooter',
  render() {
    return h('footer', { class: 'site-footer' }, h('a', {
      href: 'https://beian.miit.gov.cn/',
      target: '_blank',
      rel: 'noopener noreferrer',
    }, '浙ICP备20025327号-6'))
  },
})
