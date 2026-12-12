import gsap from '../node_modules/gsap/index.js'
import { DURATION, WIPE_AT, SCAN_AT, CHIP_AT, FEATURE_AT, vo } from './cues.js'

const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]
const tl = gsap.timeline({ paused: true, defaults: { overwrite: false } })

/* ---------- helpers ---------- */
function split(el) {
  const toks = el.textContent.trim().split(/\s+/)
  el.innerHTML = toks
    .map((t) => {
      const em = t.startsWith('*') && t.endsWith('*')
      return `<span class="w${em ? ' emph' : ''}"><span class="wi">${t.replace(/\*/g, '')}</span></span>`
    })
    .join(' ')
  return $$('.wi', el)
}
/** Reveal each word as it is spoken (times are voiceover seconds). */
function say(el, times, dur = 0.55) {
  const words = split(el)
  words.forEach((w, i) => {
    const t = i < times.length ? times[i] : times[times.length - 1] + (i - times.length + 1) * 0.1
    tl.fromTo(w, { yPercent: 118, rotate: 5 }, { yPercent: 0, rotate: 0, duration: dur, ease: 'expo.out' }, vo(t))
  })
  return words
}
function wordsOut(words, t, dur = 0.3) {
  tl.to(words, { yPercent: -118, duration: dur, ease: 'power3.in', stagger: 0.02 }, vo(t))
}
function show(el, t) { tl.set(el, { autoAlpha: 1 }, vo(t)) }
function hide(el, t) { tl.set(el, { autoAlpha: 0 }, vo(t)) }
function ring(parent, l, t, w, h, cls = '') {
  const r = document.createElement('div')
  r.className = `ring ${cls}`
  Object.assign(r.style, { left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` })
  parent.appendChild(r)
  return r
}
function pulse(el, t, hold = 1.0) {
  tl.fromTo(el, { opacity: 0, scale: 1.12 }, { opacity: 1, scale: 1, duration: 0.25, ease: 'back.out(2)' }, vo(t))
  tl.to(el, { opacity: 0, duration: 0.25 }, vo(t + hold))
}
function buildShots(screen, names) {
  const map = {}
  names.forEach((n) => {
    const img = document.createElement('img')
    img.src = `../assets/screens/${n}.png`
    screen.appendChild(img)
    map[n] = img
  })
  return map
}
/** Window geometry: left 260, top 56 + 38 title bar, 1400 x 787.5 screen. */
const WIN = { L: 260, T: 94, W: 1400, H: 787.5 }
function focus(cam, fx, fy, s, t, d = 0.8, ease = 'power3.inOut') {
  const px = WIN.L + fx * WIN.W
  const py = WIN.T + fy * WIN.H
  tl.to(cam, { x: 960 - s * px, y: 450 - s * py, scale: s, duration: d, ease }, vo(t))
}
function enterWindow(win, t) {
  tl.fromTo(
    win,
    { y: 160, scale: 0.9, rotationX: 8, rotationY: -10, transformPerspective: 2200, opacity: 0 },
    { y: 0, scale: 1, rotationX: 0, rotationY: 0, opacity: 1, duration: 1.0, ease: 'expo.out' },
    vo(t)
  )
}

gsap.set(['#cam4', '#cam5', '#cam6'], { transformOrigin: '0 0' })
gsap.set('.rays', { transformOrigin: '50% 50%' })
tl.to('.rays', { rotation: 70, duration: DURATION, ease: 'none' }, 0)

/* ---------- scene switching + wipes ---------- */
const scenes = ['#s1', '#s2', '#s3', '#s4', '#s5', '#s6', '#s7']
const wipeColors = ['#2340ff', '#2340ff', '#eef2fb', '#060a18', '#2340ff', '#2340ff']
tl.set('#s1', { autoAlpha: 1 }, 0)
WIPE_AT.forEach((tm, i) => {
  const t = vo(tm)
  tl.set('#wipe', { backgroundColor: wipeColors[i], visibility: 'visible' }, t - 0.21)
  tl.fromTo('#wipe', { xPercent: -112 }, { xPercent: 0, duration: 0.2, ease: 'power3.in' }, t - 0.2)
  tl.set(scenes[i], { autoAlpha: 0 }, t)
  tl.set(scenes[i + 1], { autoAlpha: 1 }, t)
  tl.to('#wipe', { xPercent: 112, duration: 0.2, ease: 'power3.out' }, t)
  tl.set('#wipe', { visibility: 'hidden' }, t + 0.21)
})

/* ================= SCENE 1: the hook ================= */
{
  const l1 = say($('#l1'), [0, 0.4, 0.6, 0.72, 0.88])
  wordsOut(l1, 1.55)
  const l2 = say($('#l2'), [1.72, 1.92, 2.24, 2.48, 2.76, 2.96])
  wordsOut(l2, 3.5)
  say($('#l3'), [3.84, 3.96, 4.16, 4.64, 4.8, 5.04])

  tl.set('#hh', { textContent: '7' }, vo(0.5))
  tl.set('#mmA', { textContent: '0' }, vo(0.5))
  tl.set('#mmB', { textContent: '0' }, vo(0.5))
  tl.fromTo('#clock', { scale: 1.12 }, { scale: 1, duration: 0.4, ease: 'expo.out' }, vo(0.5))
  tl.fromTo('#clock', { y: -40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'expo.out' }, 0.05)

  // The queue.
  const q = $('#queue')
  const N = 15
  for (let i = 0; i < N; i++) {
    const p = document.createElement('div')
    p.className = 'person'
    const c = i === 0 ? '#ffb020' : i % 3 === 0 ? '#6f8cff' : '#9db8ff'
    p.style.left = `${70 + i * 118}px`
    p.innerHTML = `<svg viewBox="0 0 96 200" width="96" height="200"><circle cx="48" cy="36" r="30" fill="${c}"/><path d="M6 200 V120 Q6 80 48 80 Q90 80 90 120 V200 Z" fill="${c}" opacity=".85"/></svg>`
    q.appendChild(p)
    tl.fromTo(p, { x: 1700, opacity: 0 }, { x: 0, opacity: 1, duration: 0.55, ease: 'back.out(1.4)' }, vo(1.75 + i * 0.115))
    tl.to(p, { y: -10, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: 1 }, vo(3.7 + i * 0.05))
  }

  // Wi-Fi drops.
  tl.fromTo('#wifi', { autoAlpha: 0, scale: 0.5, y: 20 }, { autoAlpha: 1, scale: 1, y: 0, duration: 0.5, ease: 'back.out(2)', transformOrigin: '50% 50%' }, vo(3.84))
  tl.set('#wifiSlash', { strokeDasharray: 300, strokeDashoffset: 300, opacity: 0 }, 0)
  tl.set('#wifiSlash', { opacity: 1 }, vo(5.04))
  tl.to('#wifiSlash', { strokeDashoffset: 0, duration: 0.25, ease: 'power2.out' }, vo(5.04))
  tl.to('#wifiArcs', { stroke: '#ff4d5e', duration: 0.05 }, vo(5.04))
  tl.to('#wifiDot', { fill: '#ff4d5e', duration: 0.05 }, vo(5.04))
  tl.to('#wifi', { opacity: 0.25, duration: 0.05, yoyo: true, repeat: 5 }, vo(5.04))
  tl.fromTo('#flash', { opacity: 0 }, { opacity: 0.5, duration: 0.06, yoyo: true, repeat: 1 }, vo(5.04))
  tl.to('#s1', { x: 14, duration: 0.04, yoyo: true, repeat: 7, ease: 'none' }, vo(5.04))
  tl.fromTo('#nosignal', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.05, yoyo: true, repeat: 3 }, vo(5.15))
  tl.set('#nosignal', { autoAlpha: 1 }, vo(5.15 + 0.4))
}

/* ================= SCENE 2: the pain ================= */
{
  const beat = (id, tIn, tOut, textId, times) => {
    tl.set(id, { autoAlpha: 0 }, 0)
    tl.set(id, { autoAlpha: 1 }, vo(tIn))
    const words = say($(textId), times, 0.5)
    const art = $('.beat-art', $(id))
    if (art) tl.fromTo(art, { x: 140, opacity: 0, rotation: 2 }, { x: 0, opacity: 1, rotation: 0, duration: 0.6, ease: 'expo.out' }, vo(tIn + 0.05))
    if (tOut) {
      tl.to(words, { yPercent: -118, duration: 0.22, ease: 'power3.in' }, vo(tOut - 0.22))
      if (art) tl.to(art, { x: -80, opacity: 0, duration: 0.22, ease: 'power3.in' }, vo(tOut - 0.22))
      tl.set(id, { autoAlpha: 0 }, vo(tOut))
    }
    return words
  }
  beat('#beatA', 5.7, 7.26, '#tA', [5.92, 6.4])
  tl.to('#spin', { rotation: 1080, duration: 1.5, ease: 'none', transformOrigin: '50% 50%' }, vo(5.8))
  tl.fromTo('#stuck', { width: '24%' }, { width: '62%', duration: 1.1, ease: 'power1.out' }, vo(5.95))

  beat('#beatB', 7.26, 8.5, '#tB', [7.28, 7.6])
  tl.fromTo('#neq', { scale: 0, rotation: -40 }, { scale: 1, rotation: 0, duration: 0.5, ease: 'back.out(2.5)' }, vo(7.5))
  tl.to('#neq', { x: 6, duration: 0.05, yoyo: true, repeat: 7, ease: 'none' }, vo(7.95))

  beat('#beatC', 8.5, 10.84, '#tC', [8.56, 9.12, 9.48, 9.56, 9.76])
  $$('.nbline').forEach((l, i) => {
    tl.fromTo(l, { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: 0.5, ease: 'none' }, vo(8.9 + i * 0.35))
  })

  beat('#beatD', 10.84, null, '#tD', [10.88, 11.12, 11.36, 11.8, 12.16, 12.4, 12.64])
}

/* ================= SCENE 3: the reveal ================= */
{
  // Wordmark letters.
  const wm = $('#wordmark')
  wm.innerHTML = 'Store'.split('').map((c) => `<span class="l">${c}</span>`).join('') + '<span class="pro">' + 'Pro'.split('').map((c) => `<span class="l">${c}</span>`).join('') + '</span>'
  const ls = $$('.l', wm)
  say($('#meet'), [13.52], 0.5)
  tl.fromTo(ls, { y: 90, opacity: 0, scale: 0.6, rotation: 6 }, { y: 0, opacity: 1, scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(2)', stagger: 0.07 }, vo(13.84))
  tl.fromTo('#wordmark', { scale: 1.06 }, { scale: 1, duration: 1.2, ease: 'expo.out', transformOrigin: '50% 50%' }, vo(14.3))

  // The bird sweeps through.
  tl.fromTo('#bird-fly', { x: 0, rotation: -12, scale: 1 }, { x: 2600, rotation: 8, scale: 0.85, duration: 1.45, ease: 'power1.inOut' }, vo(13.3))
  tl.fromTo('#bird-fly', { y: 260 }, { y: -170, duration: 0.8, ease: 'sine.out' }, vo(13.3))
  tl.to('#bird-fly', { y: 90, duration: 0.65, ease: 'sine.in' }, vo(14.1))

  const tg = $('#tagline')
  tg.textContent = 'Offline-first billing and inventory'
  say(tg, [14.88, 15.76, 16.16, 16.4], 0.6)
  tl.fromTo('#from', { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: 'expo.out' }, vo(17.28))
  tl.fromTo('#from img', { scale: 0.4, rotation: -14 }, { scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(2.4)' }, vo(17.5))
}

/* ================= SCENE 4: billing ================= */
{
  const names = ['billing-empty', 'billing-cart-1', 'billing-cart-2', 'billing-cart-3', 'billing-cart-4', 'billing-cart-5', 'billing-cart-6', 'billing-pay', 'billing-done']
  const shots = buildShots($('#screen4'), names)
  tl.set(shots['billing-empty'], { opacity: 1 }, 0)
  const cam = '#cam4'
  enterWindow('#win4', 18.72)

  // Barcode scanner card.
  const bars = $('#bars')
  const seed = [3, 1, 2, 1, 4, 1, 1, 3, 2, 2, 1, 1, 4, 2, 1, 3, 1, 2, 3, 1, 1, 2, 4, 1, 3, 1, 2, 1, 1, 3, 2, 4, 1, 2, 1, 3, 2, 1, 1, 2, 3, 1, 4, 1, 2, 2, 1, 3]
  seed.forEach((w, i) => { const b = document.createElement('i'); b.style.width = `${w * 2}px`; b.style.opacity = i % 2 ? 0 : 1; if (i % 2) b.style.background = 'transparent'; bars.appendChild(b) })
  tl.fromTo('#scanner', { x: -560, rotation: -6 }, { x: 0, rotation: -3, duration: 0.8, ease: 'back.out(1.5)' }, vo(18.9))
  tl.to('#scanner', { x: -620, duration: 0.35, ease: 'power3.in' }, vo(21.65))

  // Rings.
  const scr = $('#screen4')
  const rScan = ring(scr, 18.5, 26, 41.5, 11.5)
  const rTotal = ring(scr, 71.5, 19.5, 25.5, 18, 'blue')
  const rPrint = ring(scr, 31.3, 76.2, 11.4, 5.4)

  // Captions.
  show('#c4a', 18.85)
  const a = say($('#c4a'), [18.88, 19.2, 19.28, 19.96, 20.08, 20.24, 20.64, 20.96])
  wordsOut(a, 21.62, 0.25)
  hide('#c4a', 21.9)

  // Each scan: laser sweep, ring flash, new line on the bill.
  const order = ['billing-cart-1', 'billing-cart-2', 'billing-cart-3', 'billing-cart-4', 'billing-cart-5', 'billing-cart-6']
  SCAN_AT.forEach((t, i) => {
    tl.fromTo('#laser', { opacity: 1, y: 0 }, { y: 150, duration: 0.2, ease: 'none' }, vo(t - 0.2))
    tl.set('#laser', { opacity: 0 }, vo(t))
    tl.set(shots[order[i]], { opacity: 1 }, vo(t))
    pulse(rScan, t, 0.35)
  })
  focus(cam, 0.55, 0.45, 1.1, 20.2, 1.4, 'power2.inOut')
  pulse(rTotal, 21.0, 0.8)

  // Payment.
  tl.set(shots['billing-pay'], { opacity: 1 }, vo(21.9))
  focus(cam, 0.5, 0.52, 1.5, 21.85, 0.9)
  const chips = $$('#chips4 .chip')
  gsap.set(chips, { autoAlpha: 0, y: 40, scale: 0.8 })
  chips.forEach((c, i) => {
    tl.to(c, { autoAlpha: 1, y: 0, scale: 1, duration: 0.45, ease: 'back.out(2.2)' }, vo(CHIP_AT[i]))
    tl.to(c, { backgroundColor: '#2340ff', color: '#fff', borderColor: '#2340ff', duration: 0.2 }, vo(CHIP_AT[i] + 0.1))
  })
  tl.to(chips, { autoAlpha: 0, y: -20, duration: 0.25, stagger: 0.03, ease: 'power2.in' }, vo(24.85))

  // Receipt.
  tl.set(shots['billing-done'], { opacity: 1 }, vo(25.05))
  tl.fromTo(shots['billing-done'], { scale: 1.015 }, { scale: 1, duration: 0.4, ease: 'expo.out' }, vo(25.05))
  focus(cam, 0.5, 0.55, 1.28, 25.0, 0.9)
  show('#c4c', 25.05)
  const c = say($('#c4c'), [25.12, 26.0, 26.8, 27.12, 27.52, 27.76, 28.0])
  wordsOut(c, 28.45, 0.2)
  pulse(rPrint, 27.7, 0.9)
}

/* ================= SCENE 5: offline ================= */
{
  const names = ['offline-billing', 'offline-cart-1', 'offline-cart-2', 'offline-cart-3', 'offline-done']
  const shots = buildShots($('#screen5'), names)
  tl.set(shots['offline-billing'], { opacity: 1 }, 0)
  gsap.set('#win5', { autoAlpha: 0 })
  gsap.set('#backupWrap', { autoAlpha: 0 })

  tl.fromTo('#bigwifi', { autoAlpha: 0, scale: 0.6 }, { autoAlpha: 1, scale: 1, duration: 0.5, ease: 'back.out(2)', transformOrigin: '50% 50%' }, vo(28.82))
  tl.set('#bwSlash', { strokeDasharray: 300, strokeDashoffset: 300, opacity: 0 }, 0)
  tl.set('#bwSlash', { opacity: 1 }, vo(29.45))
  tl.to('#bwSlash', { strokeDashoffset: 0, duration: 0.3, ease: 'power2.out' }, vo(29.45))
  tl.to('#bwArcs', { stroke: '#ff4d5e', duration: 0.1 }, vo(29.45))
  tl.to('#bigwifi', { x: 10, duration: 0.04, yoyo: true, repeat: 5, ease: 'none' }, vo(29.45))
  const q = say($('#offq'), [28.9, 29.04, 29.12, 29.24, 29.52], 0.55)
  tl.to(q, { yPercent: -118, duration: 0.22, ease: 'power3.in', stagger: 0.01 }, vo(29.98))
  tl.to('#bigwifi', { autoAlpha: 0, scale: 0.7, y: -60, duration: 0.25, ease: 'power3.in' }, vo(29.98))

  // Window.
  tl.set('#win5', { autoAlpha: 1 }, vo(30.2))
  enterWindow('#win5', 30.2)
  const scr = $('#screen5')
  const rPill = ring(scr, 42.8, 1.1, 16.2, 4.6)
  const rFoot = ring(scr, 17.6, 96.6, 19.6, 3.2)
  show('#c5a', 30.3)
  const a = say($('#c5a'), [30.32, 30.8, 31.2])
  wordsOut(a, 31.95, 0.2)
  focus('#cam5', 0.5, 0.035, 2.2, 30.55, 0.8)
  pulse(rPill, 30.7, 1.2)
  focus('#cam5', 0.5, 0.45, 1.0, 31.55, 0.7)

  // It keeps billing.
  ;['offline-cart-1', 'offline-cart-2', 'offline-cart-3'].forEach((n, i) => tl.set(shots[n], { opacity: 1 }, vo(31.7 + i * 0.3)))
  tl.set(shots['offline-done'], { opacity: 1 }, vo(32.75))
  tl.fromTo(shots['offline-done'], { scale: 1.015 }, { scale: 1, duration: 0.4, ease: 'expo.out' }, vo(32.75))
  show('#c5b', 32.0)
  const b = say($('#c5b'), [32.0, 32.16, 32.56, 32.88, 33.04, 33.28, 33.44])
  wordsOut(b, 34.15, 0.2)
  focus('#cam5', 0.2, 0.97, 2.0, 33.25, 0.8)
  pulse(rFoot, 33.45, 0.8)

  // Backups.
  tl.to('#cam5', { opacity: 0, duration: 0.35 }, vo(34.3))
  tl.fromTo('#backupWrap', { autoAlpha: 0, y: 120, scale: 0.9 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.7, ease: 'expo.out', transformOrigin: '50% 50%' }, vo(34.4))
  const bw = $('#backupWrap')
  const bring = document.createElement('div')
  bring.className = 'ring'
  Object.assign(bring.style, { left: '-10px', top: '-10px', right: '-10px', bottom: '-10px', borderRadius: '30px', borderColor: '#2fd17c', boxShadow: '0 0 0 6px rgba(47,209,124,.25), 0 0 50px rgba(47,209,124,.7)' })
  bw.appendChild(bring)
  pulse(bring, 34.9, 0.9)
  tl.to('#backupWrap', { scale: 1.04, duration: 1.2, ease: 'sine.out', transformOrigin: '50% 50%' }, vo(34.6))
  show('#c5c', 34.2)
  say($('#c5c'), [34.24, 34.4, 34.96])
}

/* ================= SCENE 6: stock and reports ================= */
{
  const names = ['inventory', 'purchases', 'suppliers', 'expenses', 'reports-top']
  const shots = buildShots($('#screen6'), names)
  tl.set(shots['inventory'], { opacity: 1 }, 0)
  enterWindow('#win6', 35.9)
  const scr = $('#screen6')
  const rBanner = ring(scr, 18.5, 19.5, 79, 11.5)
  const rRow = ring(scr, 18.8, 62.6, 78.4, 7)

  show('#c6a', 35.9)
  const a = say($('#c6a'), [35.92, 36.08, 36.24, 36.72, 37.12, 37.28, 37.6])
  wordsOut(a, 38.05, 0.2)
  focus('#cam6', 0.5, 0.26, 1.5, 36.6, 0.9)
  pulse(rBanner, 37.2, 1.1)
  focus('#cam6', 0.5, 0.5, 1.0, 38.15, 0.7)

  const chips = $$('#chips6 .chip')
  gsap.set(chips, { autoAlpha: 0, y: 36, scale: 0.8 })
  chips.forEach((c, i) => {
    tl.to(c, { autoAlpha: 1, y: 0, scale: 1, duration: 0.45, ease: 'back.out(2.2)' }, vo(FEATURE_AT[i]))
    tl.to(c, { backgroundColor: '#2340ff', color: '#fff', borderColor: '#2340ff', duration: 0.2 }, vo(FEATURE_AT[i] + 0.1))
  })
  const swaps = [['purchases', 39.5], ['suppliers', 40.2], ['expenses', 41.35], ['reports-top', 42.4]]
  swaps.forEach(([n, t]) => {
    tl.set(shots[n], { opacity: 1 }, vo(t))
    tl.fromTo('#win6', { x: 40 }, { x: 0, duration: 0.45, ease: 'expo.out' }, vo(t))
  })
  focus('#cam6', 0.5, 0.6, 1.14, 42.6, 1.0)
  pulse(rRow, 43.2, 1.3)
}

/* ================= SCENE 7: the close ================= */
{
  const big = $('#s7big')
  tl.fromTo(big, { y: 140, opacity: 0, scale: 1.1 }, { y: 0, opacity: 1, scale: 1, duration: 0.7, ease: 'expo.out', transformOrigin: '0 50%' }, vo(44.92))
  const f = say($('#s7firstText'), [45.8, 46.12, 46.4], 0.6)
  tl.fromTo('#s7u', { scaleX: 0 }, { scaleX: 1, duration: 0.7, ease: 'expo.out' }, vo(46.6))
  const mods = $$('.mod')
  const mt = [47.9, 49.6, 49.85, 50.1]
  mods.forEach((m, i) => tl.fromTo(m, { y: 60, opacity: 0, scale: 0.9 }, { y: 0, opacity: 1, scale: 1, duration: 0.55, ease: 'back.out(2)' }, vo(mt[i])))
  tl.to('#s7main', { opacity: 0, y: -50, duration: 0.3, ease: 'power3.in' }, vo(50.62))
  tl.set('#s7main', { autoAlpha: 0 }, vo(50.95))

  // Bird lands and the lockup appears.
  tl.set('#lockup', { autoAlpha: 1 }, vo(50.6))
  gsap.set(['#lkDisk', '#lkBird', '#lkName', '#lkUrl', '#lkTag'], { opacity: 0 })
  tl.fromTo('#bird-fly2', { x: 0, y: 0, rotation: -8, opacity: 1, scale: 1 }, { x: 270, y: 150, rotation: 4, duration: 0.55, ease: 'power2.out' }, vo(50.35))
  tl.to('#bird-fly2', { opacity: 0, duration: 0.15 }, vo(50.85))
  tl.fromTo('#lkDisk', { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.6, ease: 'expo.out', transformOrigin: '50% 50%' }, vo(50.3))
  tl.fromTo('#lkBird', { scale: 0.86, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(2)', transformOrigin: '50% 90%' }, vo(50.85))
  tl.fromTo('#lkName', { y: 70, opacity: 0, clipPath: 'inset(0 0 100% 0)' }, { y: 0, opacity: 1, clipPath: 'inset(0 0 -20% 0)', duration: 0.7, ease: 'expo.out' }, vo(51.0))
  tl.fromTo('#lkUrl', { opacity: 0, clipPath: 'inset(0 100% 0 0)' }, { opacity: 1, clipPath: 'inset(0 0% 0 0)', duration: 0.8, ease: 'power2.out' }, vo(51.6))
  tl.fromTo('#lkTag', { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out' }, vo(52.5))
  tl.to('#lockup', { y: -8, duration: 2.4, ease: 'sine.inOut' }, vo(52.9))
  tl.to('#fade', { opacity: 1, duration: 0.6, ease: 'power2.in' }, DURATION - 0.6)
}

tl.set({}, {}, DURATION)

window.__tl = tl
window.__seek = (t) => { tl.time(t, true); return true }
window.__ready = (async () => {
  await document.fonts.ready
  await Promise.all($$('img').map((i) => (i.decode ? i.decode().catch(() => {}) : Promise.resolve())))
  tl.time(0, true)
  return true
})()
