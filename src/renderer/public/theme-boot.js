/** Read the validated appearance snapshot before styles and React paint the first frame. */
;(function () {
  var root = document.documentElement
  root.classList.toggle('is-migration', new URLSearchParams(window.location.search).get('migration') === '1')
  try {
    var boot = window.nolaTranslator?.getDesktopAppearanceBoot?.()
    var injected = boot?.theme ?? new URLSearchParams(window.location.search).get('theme')
    var pref = injected === 'dark' || injected === 'light' ? injected : 'system'

    /*
     * Renderer theme hook's storage mirror. Pre-paint writes the authoritative value
     * so the first React render agrees with the document's initial colour scheme.
     * The window query is available for launch surfaces without a settings snapshot.
     */
    if (injected !== null) {
      try { window.localStorage.setItem('heroui-theme', pref) } catch (e) { /* 忽略 */ }
    } else if (pref === 'system') {      try { window.localStorage.removeItem('heroui-theme') } catch (e) { /* 忽略 */ }
    }

    var dark =
      pref === 'dark' ||
      (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

    root.classList.toggle('dark', dark)
    root.setAttribute('data-theme', dark ? 'dark' : 'light')
    if (boot) {
      root.dataset.systemTextScale = String(boot.systemTextScale)
      root.dataset.appearanceVariables = Object.keys(boot.variables).join(' ')
      Object.entries(boot.variables).forEach(function (entry) { root.style.setProperty(entry[0], entry[1]) })
      Object.assign(root.dataset, boot.data)
    }
    // 冒烟测试靠这个标记确认"预涂真的在 CSP 下执行了"，而不是被静默拦掉。
    root.setAttribute('data-theme-booted', '1')

    /* Overlay and notification documents are transparent native surfaces. */
    if (window.location.search.indexOf('overlay=1') !== -1 || window.location.search.indexOf('overlayToast=1') !== -1) {
      root.classList.add('is-overlay')
    }
  } catch (e) {
    /* 预涂失败不阻断渲染：保持默认浅色总比白屏强 */
  }
})()
