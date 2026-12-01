import { mountPreview } from './preview.js'

const status = document.querySelector('#status')
const retry = document.querySelector('#retry')
const notice = document.querySelector('#notice')

retry.addEventListener('click', () => location.reload())
document.querySelector('#dismiss').addEventListener('click', () => { notice.hidden = true })

function showNotice(message) {
  document.querySelector('#notice-text').textContent = message
  notice.hidden = false
}

async function openApp() {
  const route = location.pathname.match(/^\/apps\/([^/]+)\/?$/)
  if (!route) throw new Error('此应用链接无效。')
  const id = decodeURIComponent(route[1])
  const response = await fetch('/api/app?' + new URLSearchParams({ id }), { cache: 'no-store' })
  if (response.status === 404) throw new Error('未找到此应用，请检查发布链接。')
  if (!response.ok) throw new Error('暂时无法加载应用，请重试。')
  const app = await response.json()
  if (typeof app.html !== 'string' || !app.html.trim()) throw new Error('此应用的发布内容为空。')
  document.title = app.title ? app.title + ' · Atoms-zyh' : '应用 · Atoms-zyh'
  mountPreview(document.querySelector('#viewer'), {
    html: app.html,
    projectId: app.projectId || id,
    scope: 'published',
    onError: showNotice,
  })
  status.hidden = true
}

openApp().catch(error => {
  document.querySelector('#status-text').textContent = error.message || '暂时无法加载应用。'
  retry.hidden = false
})
