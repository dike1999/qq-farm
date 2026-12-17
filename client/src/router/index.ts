import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { clearRouteChunkRetry, recoverRouteChunk } from './chunk-recovery'
import { menuRoutes } from './menu'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: menuRoutes.map(route => ({
        path: route.path,
        name: route.name,
        component: route.component,
      })),
    },
  ],
})

router.beforeEach(() => {
  NProgress.start()
  return true
})

router.onError((error, to) => {
  NProgress.done()
  try {
    recoverRouteChunk(error, router.resolve(to).href, window.sessionStorage, path => window.location.replace(path))
  }
  catch {
    // Browsers can deny access to sessionStorage itself.
  }
})

router.afterEach((_to, _from, failure) => {
  NProgress.done()
  if (!failure) {
    try {
      clearRouteChunkRetry(window.sessionStorage)
    }
    catch {}
  }
})

export default router
