/* global location, navigator, document, fetch */
/* StorePro landing page v2: tabs, download details from the licence server, phone behaviour. */
(function () {
  var onLicenceHost = /(^|\.)deepwebstudio\.dev$/.test(location.hostname)
  var API = onLicenceHost ? '' : 'https://licence.deepwebstudio.dev'
  var FALLBACK = 'https://licence.deepwebstudio.dev/download/StorePro-Setup-1.2.2-x64.exe'
  var pageUrl = (onLicenceHost ? location.origin : 'https://licence.deepwebstudio.dev') + '/download'
  var isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  var downloadUrl = FALLBACK

  function setText(sel, text) {
    document.querySelectorAll(sel).forEach(function (el) { el.textContent = text })
  }
  function wire() {
    document.querySelectorAll('a[data-dl]').forEach(function (a) {
      if (isPhone) {
        a.href = 'https://wa.me/?text=' + encodeURIComponent('StorePro download link. Open it on your Windows computer: ' + pageUrl)
        a.target = '_blank'
        a.rel = 'noopener'
        a.removeAttribute('download')
        if (a.dataset.phoneText) a.textContent = a.dataset.phoneText
      } else if (a.dataset.dl === 'file') {
        a.href = downloadUrl
      }
    })
  }
  wire()
  fetch(API + '/api/config', { mode: 'cors' })
    .then(function (r) { return r.json() })
    .then(function (c) {
      if (c.downloadUrl) downloadUrl = c.downloadUrl
      if (c.version) setText('[data-version]', c.version)
      if (c.sizeMb) setText('[data-size]', c.sizeMb + ' MB')
      wire()
    })
    .catch(function () {})

  // Product tabs.
  document.querySelectorAll('[role="tablist"]').forEach(function (list) {
    var tabs = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'))
    function show(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab
        t.setAttribute('aria-selected', on ? 'true' : 'false')
        t.tabIndex = on ? 0 : -1
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on
      })
      if (focus) tab.focus()
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { show(t) })
      t.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') show(tabs[(i + 1) % tabs.length], true)
        if (e.key === 'ArrowLeft') show(tabs[(i + tabs.length - 1) % tabs.length], true)
      })
    })
  })
})()
