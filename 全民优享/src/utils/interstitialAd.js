/**
 * 插屏广告：预创建 + 展示；失败静默，不打断业务
 */
const cache = new Map()

export function ensureInterstitialAd(adUnitId) {
  const id = String(adUnitId || '').trim()
  if (!id || id.includes('placeholder')) return null
  // #ifdef MP-WEIXIN
  if (typeof wx === 'undefined' || !wx.createInterstitialAd) return null
  if (cache.has(id)) return cache.get(id)
  try {
    const ad = wx.createInterstitialAd({ adUnitId: id })
    cache.set(id, ad)
    return ad
  } catch (e) {
    console.warn('[interstitial] create', e)
    return null
  }
  // #endif
  return null
}

export function showInterstitialAd(adUnitId) {
  const id = String(adUnitId || '').trim()
  return new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    const ad = ensureInterstitialAd(id)
    if (!ad) {
      resolve({ ok: false, skipped: true })
      return
    }
    ad.show()
      .then(() => resolve({ ok: true }))
      .catch((err) => {
        console.warn('[interstitial] show', err)
        resolve({ ok: false, err })
      })
    return
    // #endif
    resolve({ ok: false, skipped: true })
  })
}
