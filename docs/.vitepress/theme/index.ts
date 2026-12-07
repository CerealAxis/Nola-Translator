import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import DocLayout from './DocLayout.vue'
import Linkcard from './Linkcard.vue'
import ShadcnInstall from './ShadcnInstall.vue'
import { NProgress } from 'nprogress-v2'
import { VitepressDemoBox, VitepressDemoPlaceholder } from 'vitepress-demo-plugin/client'
import 'nprogress-v2/dist/index.css'
import 'vitepress-demo-plugin/style.css'
import 'vitepress-markdown-timeline/dist/theme/index.css'
import './style.css'
import '../../media-src/vis/design-demo.css'
import './style/index.css'
import 'virtual:group-icons.css'

export default {
  extends: DefaultTheme,
  Layout: DocLayout,
  enhanceApp({ app, router }) {
    app.component('Linkcard', Linkcard)
    app.component('ShadcnInstall', ShadcnInstall)
    app.component('VitepressDemoBox', VitepressDemoBox)
    app.component('VitepressDemoPlaceholder', VitepressDemoPlaceholder)
    if (typeof window === 'undefined') return
    NProgress.configure({ showSpinner: false })
    router.onAfterRouteChanged = () => { NProgress.done() }
    router.onBeforeRouteChange = async href => {
      const url = new URL(href, window.location.href)
      const oldPage = url.pathname.match(/^(.*\/(?:zh-CN|zh-HK|zh-TW|en|ja|ko)\/getting-started\/)(local-models|cloud-models|custom-models)(?:\.html|\/)?$/)
      if (oldPage) {
        const section = { 'local-models': 'local', 'cloud-models': 'cloud', 'custom-models': 'custom' }[oldPage[2]]
        await router.go(`${oldPage[1]}model-management#${section}`)
        return false
      }
      NProgress.start()
    }
  },
} satisfies Theme
