import { mountPreview } from './preview.js'

const el = id => document.getElementById(id)
const projectPrefix = 'forma:project:v1:'
const activeKey = 'forma:active:v1'
const projects = new Map()
const generating = new Map()
const publishing = new Set()
const unsaved = new Set()
const drafts = new Map()
const starters = [
  { icon: 'list', title: '任务清单', detail: '添加待办、勾选进度、筛选任务', prompt: '做一个任务清单，可以添加待办、勾选完成，按全部、进行中和已完成筛选任务，并保存我的清单。' },
  { icon: 'timer', title: '专注计时器', detail: '设置时长，记录每一次专注', prompt: '做一个专注计时器，可以设置时长、开始、暂停和重置倒计时，完成后保存专注记录。' },
  { icon: 'wallet', title: '每周记账本', detail: '分类记录收支，查看本周汇总', prompt: '做一个每周记账本，可以按日期和分类添加收入或支出，查看本周收支汇总、删除流水，并保存账目。' },
]
let current
let view = 'preview'
let phone = false
let mountedProject = ''
let mountedHtml = ''
let unmount
let toastTimer

function element(tag, className, value) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (value !== undefined) node.textContent = value
  return node
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  use.setAttribute('href', '#i-' + name)
  svg.append(use)
  return svg
}

function notify(message) {
  clearTimeout(toastTimer)
  el('toast').textContent = message
  el('toast').hidden = false
  toastTimer = setTimeout(() => { el('toast').hidden = true }, 5000)
}

function loadProjects() {
  let selected
  try {
    selected = localStorage.getItem(activeKey)
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(projectPrefix)) continue
      try {
        const project = JSON.parse(localStorage.getItem(key))
        if (!project || key !== projectPrefix + project.id || typeof project.title !== 'string' ||
          typeof project.html !== 'string' || !Array.isArray(project.chat)) continue
        projects.set(project.id, project)
      } catch { /* An unreadable project must not block opening the others. */ }
    }
  } catch { /* The workspace can still be used in memory. */ }
  return projects.get(selected) || sortedProjects()[0]
}

function sortedProjects() {
  return [...projects.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

function persist(project) {
  project.updatedAt = Date.now()
  try {
    localStorage.setItem(projectPrefix + project.id, JSON.stringify(project))
    unsaved.delete(project.id)
  } catch {
    unsaved.add(project.id)
    notify('浏览器未能保存项目，请检查存储空间或站点权限。')
  }
  if (current === project) renderSaveState()
}

function renderSaveState() {
  const warning = unsaved.has(current.id)
  const node = el('save-state')
  node.replaceChildren(element('i'), document.createTextNode(warning ? '本机保存失败' : '已保存到本机'))
  node.classList.toggle('warning', warning)
}

function newProject() {
  const project = { id: crypto.randomUUID(), title: '未命名项目', html: '', version: 0, chat: [], updatedAt: Date.now() }
  projects.set(project.id, project)
  persist(project)
  return project
}

function setMobile(panel) {
  el('panels').dataset.mobile = panel
  el('mobile-chat').setAttribute('aria-pressed', String(panel === 'chat'))
  el('mobile-preview').setAttribute('aria-pressed', String(panel === 'preview'))
}

function selectProject(project) {
  if (current) drafts.set(current.id, el('prompt').value)
  current = project
  el('prompt').value = drafts.get(project.id) || ''
  try { localStorage.setItem(activeKey, project.id) } catch { /* Project persistence reports storage failures. */ }
  view = 'preview'
  phone = false
  setMobile(project.html ? 'preview' : 'chat')
  renderProject()
}

function openNew() {
  if (el('project-dialog').open) el('project-dialog').close()
  selectProject(newProject())
  el('prompt').focus()
}

function showLibrary() {
  const list = el('project-list')
  list.replaceChildren()
  for (const project of sortedProjects()) {
    const button = element('button', 'project-item')
    button.setAttribute('aria-current', String(project.id === current.id))
    const info = element('span')
    const date = new Date(project.updatedAt).toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    info.append(element('strong', '', project.title), element('small', '', date + ' · ' + (project.version ? '版本 ' + project.version : '草稿')))
    button.append(icon('layer'), info, icon(project.id === current.id ? 'check' : 'chevron'))
    button.addEventListener('click', () => { el('project-dialog').close(); selectProject(project) })
    list.append(button)
  }
  el('project-dialog').showModal()
}

function renderWelcome(container) {
  const intro = element('div', 'chat-welcome')
  const logo = element('img', 'agent-logo')
  logo.src = '/atom-mark.svg'
  logo.alt = ''
  logo.width = logo.height = 44
  intro.append(logo, element('h3', '', '想做一个什么应用？'), element('p', '', '写下你的想法，或从下面的示例开始。'))
  const choices = element('div', 'starters')
  for (const starter of starters) {
    const button = element('button', 'starter')
    const symbol = element('span', 'starter-icon')
    symbol.append(icon(starter.icon))
    const labels = element('span')
    labels.append(element('strong', '', starter.title), element('small', '', starter.detail))
    button.append(symbol, labels, icon('arrow'))
    button.addEventListener('click', () => {
      el('prompt').value = starter.prompt
      updateComposer()
      el('prompt').focus()
    })
    choices.append(button)
  }
  container.append(intro, choices)
}

function retryButton(prompt) {
  const button = element('button', 'retry-btn', '重试生成')
  button.addEventListener('click', () => generate(prompt))
  return button
}

function renderChat() {
  const container = el('conversation-body')
  container.replaceChildren()
  if (!current.chat.length) { renderWelcome(container); return }
  for (const [index, message] of current.chat.entries()) {
    const bubble = element('article', 'message ' + message.role)
    const meta = element('div', 'message-head')
    const author = message.role === 'user' ? '你' : 'Atoms-zyh'
    meta.append(element('strong', '', author))
    if (message.time) {
      meta.append(element('time', '', new Date(message.time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })))
    }
    bubble.append(meta, element('p', '', message.text))
    if (index === current.chat.length - 1 && message.role === 'error' && message.prompt && !generating.has(current.id)) {
      bubble.append(retryButton(message.prompt))
    }
    container.append(bubble)
  }
  const last = current.chat.at(-1)
  if (generating.has(current.id)) {
    const pending = element('div', 'pending')
    pending.append(element('span', 'spinner'), element('span', '', '正在编写应用代码…'))
    container.append(pending)
  } else if (last?.role === 'user') {
    const interrupted = element('article', 'message error')
    interrupted.append(element('p', '', '上次生成中断了，可以重新发送这条需求。'), retryButton(last.text))
    container.append(interrupted)
  }
  container.scrollTop = container.scrollHeight
}

function updateComposer() {
  el('send-button').disabled = !el('prompt').value.trim() || generating.has(current.id)
}

function publicUrl(project) {
  if (!project.url) return null
  try {
    const url = new URL(project.url, location.origin)
    return url.origin === location.origin && url.pathname === '/apps/' + project.id ? url.href : null
  } catch { return null }
}

function renderActions() {
  const hasPublished = Boolean(publicUrl(current))
  const upToDate = hasPublished && current.version === current.publicVersion && current.title === current.publicTitle
  const busy = publishing.has(current.id)
  el('publish-button').disabled = !current.html || busy || generating.has(current.id)
  el('publish-button').title = current.html ? '' : '生成应用后即可发布'
  el('publish-button').querySelector('span').textContent = busy ? '发布中…' : upToDate ? '查看发布' : hasPublished ? '更新发布' : '发布应用'
  el('published-button').hidden = !hasPublished || upToDate
}

function renderStageStatus() {
  const start = generating.get(current.id)
  const elapsed = start ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0
  el('stage-state').textContent = start ? '正在生成 · ' + elapsed + ' 秒' : current.html ? '版本 ' + current.version + ' · 可预览' : '等待生成'
  el('stage-dot').className = 'state-dot ' + (start ? 'busy' : current.html ? 'ready' : '')
}

function renderStage() {
  const project = current
  const hasApp = Boolean(project.html)
  const code = view === 'source'
  const frame = el('preview-frame')
  if (mountedProject !== project.id || mountedHtml !== project.html) {
    unmount?.()
    unmount = undefined
    mountedProject = project.id
    mountedHtml = project.html
    el('runtime-error').textContent = ''
    if (hasApp) {
      unmount = mountPreview(frame, { projectId: project.id, html: project.html, onError(message) {
        if (current.id !== project.id) return
        el('runtime-error').textContent = '预览提示 · ' + String(message)
        el('runtime-error').hidden = view !== 'preview'
      } })
    }
    el('source-code').textContent = project.html
  }
  el('preview-tab').setAttribute('aria-pressed', String(!code))
  el('source-tab').setAttribute('aria-pressed', String(code))
  el('desktop').disabled = el('phone').disabled = code || !hasApp
  el('desktop').setAttribute('aria-pressed', String(!phone))
  el('phone').setAttribute('aria-pressed', String(phone))
  frame.classList.toggle('is-phone', phone)
  frame.hidden = !hasApp || code
  el('source-view').hidden = !hasApp || !code
  el('empty-canvas').hidden = hasApp
  el('runtime-error').hidden = code || !el('runtime-error').textContent
  const busy = generating.has(project.id)
  el('empty-title').textContent = busy ? '正在构建你的应用' : code ? '这里会显示应用源码' : '你的应用将在这里运行'
  el('empty-caption').textContent = busy ? '代码生成完成后，应用将自动呈现。' : code ? '生成后可查看完整的 HTML、CSS 和 JavaScript。' : '发送第一条需求，开始构建应用。'
  renderStageStatus()
}

function renderProject() {
  document.title = current.title + ' · Atoms-zyh 应用工作台'
  el('project-title').textContent = current.title
  renderSaveState()
  renderActions()
  renderChat()
  updateComposer()
  renderStage()
}

async function post(path, body) {
  let response
  try {
    response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch { throw new Error('网络连接中断，请检查网络后重试。') }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const reason = typeof data?.error === 'string' ? data.error : data?.error?.message
    throw new Error(reason || (response.status === 504 ? '生成超时，请缩小需求后重试。' : '请求失败（' + response.status + '），请稍后重试。'))
  }
  return data
}

function promptTitle(prompt) {
  const starter = starters.find(example => prompt === example.prompt)
  if (starter) return starter.title
  const clean = prompt.replace(/^\s*(?:请)?(?:帮我|替我)?(?:制作|设计|生成|开发|创建|做|写)(?:一个|个)?\s*/, '').split(/[，。！？\n]/)[0].trim() || prompt
  return Array.from(clean).slice(0, 22).join('')
}

async function generate(raw) {
  const prompt = raw.trim()
  const project = current
  if (!prompt || generating.has(project.id)) return
  const previousHtml = project.html
  if (project.title === '未命名项目' && !project.chat.length) project.title = promptTitle(prompt)
  generating.set(project.id, Date.now())
  project.chat.push({ role: 'user', text: prompt, time: Date.now() })
  if (el('prompt').value.trim() === prompt) el('prompt').value = ''
  persist(project)
  renderProject()
  try {
    const result = await post('/api/generate', { prompt, ...(previousHtml && { previousHtml }) })
    if (typeof result?.html !== 'string' || !result.html.trim()) throw new Error('未收到应用代码，请重试。')
    project.html = result.html
    project.version += 1
    project.chat.push({ role: 'assistant', text: '版本 ' + project.version + ' 已生成。你可以直接操作预览，也可以继续描述想修改的地方。', time: Date.now() })
    if (current === project) {
      view = 'preview'
      setMobile('preview')
    }
  } catch (error) {
    project.chat.push({ role: 'error', text: '生成失败。' + error.message, prompt, time: Date.now() })
  } finally {
    generating.delete(project.id)
    persist(project)
    if (current === project) renderProject()
  }
}

function showPublic(project) {
  const url = publicUrl(project)
  if (!url) return
  el('public-url').value = url
  el('open-public').href = url
  el('copy-url').querySelector('span').textContent = '复制链接'
  el('publish-dialog').showModal()
}

async function publish() {
  const project = current
  if (!project.html || publishing.has(project.id) || generating.has(project.id)) return
  const { version, title } = project
  if (publicUrl(project) && version === project.publicVersion && title === project.publicTitle) { showPublic(project); return }
  publishing.add(project.id)
  renderActions()
  try {
    if (!project.editToken) { project.editToken = crypto.randomUUID(); persist(project) }
    const result = await post('/api/publish', { projectId: project.id, html: project.html, title, editToken: project.editToken })
    if (!publicUrl({ id: project.id, url: result?.url }) || typeof result?.editToken !== 'string') throw new Error('服务端未返回有效的公开链接，请重试。')
    Object.assign(project, { url: result.url, editToken: result.editToken, publicVersion: version, publicTitle: title })
    persist(project)
    if (current === project) showPublic(project)
  } catch (error) {
    notify('「' + title + '」发布失败。' + error.message)
  } finally {
    publishing.delete(project.id)
    if (current === project) renderActions()
  }
}

for (const id of ['projects-button', 'trail-projects']) el(id).addEventListener('click', showLibrary)
for (const id of ['new-button', 'library-new']) el(id).addEventListener('click', openNew)
for (const button of document.querySelectorAll('.close-dialog')) button.addEventListener('click', () => button.closest('dialog').close())
el('rename-button').addEventListener('click', () => {
  el('rename-input').value = current.title
  el('rename-dialog').showModal()
  el('rename-input').select()
})
el('rename-form').addEventListener('submit', event => {
  event.preventDefault()
  const title = el('rename-input').value.trim()
  if (!title) { el('rename-input').focus(); return }
  current.title = title
  persist(current)
  el('rename-dialog').close()
  renderProject()
})
el('mobile-chat').addEventListener('click', () => setMobile('chat'))
el('mobile-preview').addEventListener('click', () => setMobile('preview'))
el('preview-tab').addEventListener('click', () => { view = 'preview'; renderStage() })
el('source-tab').addEventListener('click', () => { view = 'source'; renderStage() })
el('desktop').addEventListener('click', () => { phone = false; renderStage() })
el('phone').addEventListener('click', () => { phone = true; renderStage() })
el('composer').addEventListener('submit', event => { event.preventDefault(); generate(el('prompt').value) })
el('prompt').addEventListener('input', updateComposer)
el('prompt').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && !matchMedia('(pointer: coarse)').matches) {
    event.preventDefault()
    generate(el('prompt').value)
  }
})
el('publish-button').addEventListener('click', publish)
el('published-button').addEventListener('click', () => showPublic(current))
el('copy-url').addEventListener('click', async () => {
  const input = el('public-url')
  try {
    await navigator.clipboard.writeText(input.value)
    el('copy-url').querySelector('span').textContent = '已复制'
  } catch {
    input.select()
    el('copy-url').querySelector('span').textContent = document.execCommand('copy') ? '已复制' : '请手动复制'
  }
})
selectProject(loadProjects() || newProject())
setInterval(() => { if (generating.has(current.id)) renderStageStatus() }, 1000)
