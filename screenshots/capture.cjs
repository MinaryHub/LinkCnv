/* Takes the store / listing screenshots from the real app running on its simulator.
 *
 *   cd ui && pnpm build && cd ..
 *   PYTHON=core/.venv/bin/python node screenshots/capture.cjs        # about a minute, both languages
 *
 * Needs Node with Playwright. Uses its own temporary data folder, so no existing setup is touched. */
const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const PYTHON = path.resolve(ROOT, process.env.PYTHON ?? 'core/.venv/bin/python')
const VIEW = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }        // 1920 x 1080
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const TEXT = {
  ko: { port: 8101, name: '포장 라인 컨베이어', notes: ['검수 완료', '벨트 교체 후 길이 조정', '작은 상자용 속도'], next: '다음', edit: '설정 편집' },
  en: { port: 8102, name: 'Packing line conveyor', notes: ['Acceptance test passed', 'New belt, length adjusted', 'Speed for small boxes'], next: 'Next', edit: 'Edit setup' },
}

async function shoot(browser, lang) {
  const T = TEXT[lang], base = `http://127.0.0.1:${T.port}`
  const data = fs.mkdtempSync(path.join(os.tmpdir(), `linkcnv-shots-${lang}-`))
  const srv = spawn(PYTHON, ['-m', 'linkcnv.main', '--port', String(T.port)], { cwd: path.join(ROOT, 'core'), env: { ...process.env, LINKCNV_DATA: data }, stdio: 'ignore' })
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(`${base}/api/health`)).ok) break } catch { /* not up yet */ }
      if (i > 60) throw new Error(`${lang}: the app did not start`)
      await sleep(500)
    }
    const api = async (method, url, body) => {
      const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`)
      return r.json()
    }
    const page = async (theme) => {
      const c = await browser.newContext(VIEW)
      await c.addInitScript(([l, t]) => { localStorage.setItem('linkcnv.lang', l); localStorage.setItem('linkcnv.theme', t) }, [lang, theme])
      const p = await c.newPage()
      p.on('pageerror', (e) => console.log(lang, 'page error:', e.message))
      return p
    }
    const save = async (p, name) => { await p.mouse.move(2, 718); await sleep(300); await p.screenshot({ path: path.join(__dirname, lang, `${name}.png`) }); console.log(lang, name) }
    const dark = await page('dark'), light = await page('light')

    // a small history of settings
    const prof = await api('GET', '/config/profile')
    const put = (note) => api('PUT', `/config/profile?note=${encodeURIComponent(note)}`, prof)
    prof.module.name = T.name
    prof.module.length_mm = 2400
    prof.diagnostics = { ...prof.diagnostics, sample_period_s: 0.4 }      // enough motor data for its chart in half a minute
    for (const r of Object.values(prof.recipes)) r.jam_timeout_ms = 20000
    const first = await put(T.notes[0])
    await api('PATCH', `/config/versions/${first.version}`, { note: T.notes[0], pinned: true })
    prof.module.length_mm = 3000; prof.sensors[1].debounce_ms = 30
    await put(T.notes[1])
    prof.recipes.default.speed_pct = 70; prof.recipes.slow.speed_pct = 35
    await put(T.notes[2])

    await light.goto(`${base}/versions`)
    await light.getByRole('button', { name: new RegExp(T.notes[0]) }).click()
    await sleep(700); await save(light, '07-versions')

    // easy setup: what to connect, then the result with its wiring table
    await light.goto(`${base}/setup`); await sleep(700)
    const next = light.getByRole('button', { name: T.next, exact: true })
    await next.click()
    await light.getByRole('spinbutton').nth(2).fill('15')                       // m/min
    await next.click()
    await light.getByRole('button', { name: /GPIO/ }).first().click(); await sleep(400)
    await save(light, '04-easy-setup')
    await next.click(); await sleep(900)
    await light.evaluate(() => { for (const e of document.querySelectorAll('*')) e.scrollTop = 0 }); await save(light, '05-wiring-table')

    // edit in 3D, with the exit sensor selected
    await dark.goto(`${base}/sim`); await sleep(1500)
    await dark.getByRole('button', { name: T.edit }).click(); await sleep(700)
    await dark.getByRole('button', { name: /out_pe/ }).click(); await sleep(900)
    await save(dark, '06-edit-in-3d')

    // running
    await api('POST', '/control/start')
    await api('POST', '/sim', { op: 'auto_feed', interval_ms: 1900, size: 'random' })
    const t0 = Date.now()
    await dark.goto(`${base}/`); await sleep(12000); await save(dark, '01-run')
    await dark.goto(`${base}/sim`); await sleep(5000); await save(dark, '02-3d-simulation')

    // motor health needs about a minute's worth of samples to know what is normal
    await dark.goto(`${base}/diag`); await sleep(Math.max(0, 40000 - (Date.now() - t0))); await save(dark, '09-motor-health')

    // manual operation: hold the forward button
    await api('POST', '/sim', { op: 'auto_feed', interval_ms: 0 }).catch(() => {})
    await api('POST', '/control/stop')
    await api('POST', '/control/manual')
    await dark.goto(`${base}/manual`); await sleep(900)
    const f = await dark.locator('button.btn.select-none').nth(1).boundingBox()
    await dark.mouse.move(f.x + f.width / 2, f.y + 24); await dark.mouse.down(); await sleep(1500)
    await dark.screenshot({ path: path.join(__dirname, lang, '08-manual.png') }); console.log(lang, '08-manual')
    await dark.mouse.up(); await api('POST', '/control/auto')

    // a jam, with the steps to clear it
    await api('POST', '/sim', { op: 'clear' }).catch(() => {})
    for (const r of Object.values(prof.recipes)) r.jam_timeout_ms = 2500
    await put('')
    await dark.goto(`${base}/`)
    await api('POST', '/control/start')
    await dark.locator('button', { hasText: /물품 올리기|Place|item/i }).first().click().catch(() => {})
    for (let i = 0; i < 40 && (await api('GET', '/status')).state !== 'jam'; i++) await sleep(250)
    await sleep(900); await save(dark, '03-problem-guide')
  } finally { srv.kill() }
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const res = await Promise.allSettled(Object.keys(TEXT).map((l) => shoot(browser, l)))
  await browser.close()
  for (const r of res) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1 }
})()
