import { request, USE_REMOTE } from '../api/request.js'
import { pickAvatarStoragePath, isTempAvatarPath } from './uploadAvatar.js'

function guessMime(filePath = '', kind = 'image') {
  const p = String(filePath).toLowerCase()
  if (kind === 'video') return 'video/mp4'
  if (p.endsWith('.png')) return 'image/png'
  if (p.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

/** 本地临时文件 → /uploads 路径 */
export function uploadMediaFile(filePath, { folder = 'vote', kind = 'image' } = {}) {
  if (!filePath) return Promise.reject(new Error('无文件'))
  if (!USE_REMOTE) return Promise.resolve({ path: filePath })
  const raw = String(filePath).trim()
  if (!isTempAvatarPath(raw) && (raw.startsWith('/uploads/') || /^https?:\/\//i.test(raw))) {
    return Promise.resolve({ path: pickAvatarStoragePath(raw) || raw })
  }
  return new Promise((resolve, reject) => {
    const fs = uni.getFileSystemManager && uni.getFileSystemManager()
    if (!fs || typeof fs.readFile !== 'function') {
      reject(new Error('无法读取文件'))
      return
    }
    fs.readFile({
      filePath: raw,
      encoding: 'base64',
      success: async (res) => {
        try {
          const mime = guessMime(raw, kind)
          const data = await request('/api/traffic/v1/me/upload', {
            method: 'POST',
            timeout: 60000,
            data: {
              mime,
              folder,
              base64: `data:${mime};base64,${res.data}`,
            },
          })
          const path = pickAvatarStoragePath(data) || (data && data.path) || ''
          if (!path) {
            reject(new Error('上传未返回有效路径'))
            return
          }
          resolve({ ...(data || {}), path })
        } catch (e) {
          reject(e)
        }
      },
      fail: (err) => reject(err || new Error('读取失败')),
    })
  })
}
