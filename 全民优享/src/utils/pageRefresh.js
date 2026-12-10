/**
 * 模块级订阅首页/页面下拉刷新（与 bindPullRefresh 互补）
 */
import { onPullDownRefresh } from '@dcloudio/uni-app'

const handlers = new Set()

let bound = false
function ensureBound() {
  if (bound) return
  bound = true
  onPullDownRefresh(async () => {
    const list = [...handlers]
    try {
      await Promise.all(
        list.map(async (fn) => {
          try {
            await fn()
          } catch (e) {
            console.warn('[pageRefresh]', e && e.message)
          }
        })
      )
    } finally {
      try {
        uni.stopPullDownRefresh()
      } catch (_) {}
    }
  })
}

/** 注册一次下拉回调；组件卸载时请自行不再依赖（Set 去重按函数引用） */
export function onPagePullRefresh(fn) {
  if (typeof fn !== 'function') return () => {}
  ensureBound()
  handlers.add(fn)
  return () => handlers.delete(fn)
}
