// React owns normal startup failures. This handles only an entry module that never mounts.
window.setTimeout(() => {
  const root = document.getElementById('root')
  const splash = document.getElementById('splash')
  if (!root || root.childElementCount || !splash || splash.hasAttribute('data-exit')) return
  const locale = (navigator.language || '').toLowerCase()
  const copy = locale.startsWith('zh')
    ? /(?:-hant|-tw|-hk|-mo)/.test(locale) ? { title: '介面啟動逾時', reload: '重新載入' }
      : { title: '界面启动超时', reload: '重新加载' }
    : locale.startsWith('ja') ? { title: '起動がタイムアウトしました', reload: '再読み込み' }
    : locale.startsWith('ko') ? { title: '시작 시간이 초과되었습니다', reload: '새로고침' }
    : { title: 'Startup timed out', reload: 'Reload' }
  const panel = document.createElement('div')
  panel.className = 'nola-splash__failure'
  const title = document.createElement('h1')
  title.setAttribute('role', 'alert')
  title.textContent = copy.title
  const reload = document.createElement('button')
  reload.type = 'button'
  reload.textContent = copy.reload
  reload.addEventListener('click', () => location.reload())
  panel.append(title, reload)
  splash.removeAttribute('aria-hidden')
  splash.replaceChildren(panel)
}, 45_000)
