import { mkdirSync } from 'fs'
import { chromium } from 'playwright-core'

const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars'] })
const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
const errs = []
p.on('pageerror', (e) => errs.push(String(e)))
p.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
const settle = async (ms = 1200) => {
  await p.waitForTimeout(400)
  await p.waitForSelector('.sim-busy', { state: 'detached', timeout: 60000 }).catch(() => {})
  await p.waitForTimeout(ms)
}
await p.goto('http://127.0.0.1:8765/', { waitUntil: 'networkidle' })
await p.evaluate(() => {
  localStorage.clear()
  localStorage.setItem('fsl.mode', 'learn')
})
await p.reload({ waitUntil: 'networkidle' })
await p.locator('.lesson-item:has-text("Rack to run")').click()
await settle()
await p.screenshot({ path: `${OUT}/r1-top.png` })
const lab = p.locator('.rack-lab')
await lab.scrollIntoViewIfNeeded()
await settle(600)
await p.screenshot({ path: `${OUT}/r2-lab.png` })
await p.locator('.rk-ref:has-text("Single-node") button:has-text("Load this design")').click()
await lab.scrollIntoViewIfNeeded()
await settle()
await p.screenshot({ path: `${OUT}/r3-symphony.png` })
await p.locator('.rk-ref:has-text("Rack-scale") button:has-text("Load this design")').click()
await lab.scrollIntoViewIfNeeded()
await settle()
await p.screenshot({ path: `${OUT}/r4-nvl72.png` })
await p.locator('.ladder').scrollIntoViewIfNeeded()
await settle(400)
await p.screenshot({ path: `${OUT}/r5-ladder.png` })
await p.locator('.lesson-item:has-text("big picture"), .lesson-item:has-text("Big picture")').first().click().catch(() => {})
await settle()
const sys = p.locator('.lever:has-text("Cutting the host tax")')
if (await sys.count()) {
  await sys.locator('.lever-head').click()
  await sys.scrollIntoViewIfNeeded()
  await settle(400)
  await p.screenshot({ path: `${OUT}/r6-lever.png` })
}
console.log(JSON.stringify(errs))
await b.close()
