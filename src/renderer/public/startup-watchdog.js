// React owns normal startup failures. This handles only an entry module that never mounts.
window.setTimeout(() => {
  const root = document.getElementById('root')
  const splash = document.getElementById('splash')
  if (!root || root.childElementCount || !splash || splash.hasAttribute('data-exit')) return
  const locale = (navigator.language || '').toLowerCase()
  const copy = locale.startsWith('zh')
    ? { title: '界面启动失败', detail: '界面在 45 秒内未能载入。请重新载入；如果问题反复出现，请附上本次启动日志。', reload: '重新载入界面' }
    : locale.startsWith('ja')
      ? { title: 'インターフェースの起動に失敗しました', detail: 'インターフェースは 45 秒以内に読み込まれませんでした。再読み込みしてください。問題が繰り返される場合は、今回の起動ログを添えてお問い合わせください。', reload: 'インターフェースを再読み込み' }
      : locale.startsWith('ko')
        ? { title: '인터페이스 시작 실패', detail: '인터페이스가 45초 이내에 로드되지 않았습니다. 다시 로드해 주세요. 문제가 반복되면 이번 시작 로그를 첨부해 문의해 주세요.', reload: '인터페이스 다시 로드' }
      : { title: 'The interface did not start', detail: 'The interface did not load within 45 seconds. Reload it; if this repeats, include the current launch log.', reload: 'Reload the window' }
  const panel = document.createElement('div')
  panel.setAttribute('role', 'alertdialog')
  panel.setAttribute('aria-modal', 'true')
  panel.style.cssText = 'position:relative;z-index:2;max-width:440px;margin:24px;padding:24px;border:1px solid #d6e3f5;border-radius:20px;background:#fff;color:#18253c;box-shadow:0 20px 60px #233e7133;font:14px system-ui'
  const title = document.createElement('h4')
  title.textContent = copy.title
  title.style.cssText = 'margin:0 0 12px;font-size:1.25rem;line-height:1.75rem;font-weight:600'
  const detail = document.createElement('p')
  detail.textContent = copy.detail
  detail.style.cssText = 'line-height:1.6;margin:0 0 20px'
  const reload = document.createElement('button')
  reload.type = 'button'
  reload.textContent = copy.reload
  reload.style.cssText = 'padding:10px 18px;border:0;border-radius:12px;background:#0879ee;color:#fff;cursor:pointer'
  reload.addEventListener('click', () => location.reload())
  panel.append(title, detail, reload)
  splash.replaceChildren(panel)
}, 45_000)
