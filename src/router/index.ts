import { createRouter, createWebHistory } from 'vue-router'
import HomePage from '../pages/HomePage.vue'
import { pages } from './pages'

// The same build can be served at the domain root or under a project path.
// In production the entry script lives in assets/ directly below that base.
const base = import.meta.env.DEV
  ? '/'
  : new URL(/* @vite-ignore */ '..', import.meta.url).pathname

export const router = createRouter({
  history: createWebHistory(base),
  routes: [
    {
      path: '/',
      alias: '/index.html',
      component: HomePage,
      meta: { title: 'Утилиты' },
    },
    ...pages.map(({ slug, title }) => ({
      path: '/' + slug,
      alias: ['/' + slug + '.html', '/' + slug + '/index.html'],
      component: () => import(`../pages/${slug}/index.vue`),
      meta: { title },
    })),
  ],
  scrollBehavior: (_to, _from, savedPosition) => savedPosition ?? { top: 0 },
})

router.afterEach((route) => {
  if (typeof route.meta.title === 'string') document.title = route.meta.title
})
