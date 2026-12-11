// Captures high-resolution stills for sharing. Usage: node demo/screens.mjs <out-dir> <idea_reply.json>
import { mkdirSync, readFileSync } from 'fs'
import { chromium } from 'playwright-core'

const [OUT, REPLY] = process.argv.slice(2)
const URL = process.env.FSL_URL || 'http://127.0.0.1:8765/'
mkdirSync(OUT, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--hide-scrollbars'] })
const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
const providers = await (await fetch(new globalThis.URL('/api/assistant/providers', URL))).json()
await p.route('**/api/assistant/providers*', (r) => r.fulfill({ json: { ...providers, settings: { ...providers.settings, provider: 'offline' } } }))
await p.route('**/api/assistant/chat', (r) => r.fulfill({ json: JSON.parse(readFileSync(REPLY, 'utf8')) }))

const settle = async (ms = 1200) => {
  await p.waitForTimeout(350)
  await p.waitForSelector('.sim-busy', { state: 'detached', timeout: 60000 }).catch(() => {})
  await p.waitForTimeout(ms)
}
const knob = (label) => p.locator(`.learn .knob:has(.knob-label:has-text("${label}"))`)
const choose = (label, opt) => knob(label).locator(`button:has-text("${opt}")`).first().click()
const view = (name) => p.locator(`.learn .view-toolbar button:has-text("${name}")`).click()
const lesson = (t) => p.locator(`.lesson-item:has-text("${t}")`).first().click()
const shot = (name) => p.screenshot({ path: `${OUT}/${name}.png` })

await p.goto(URL, { waitUntil: 'networkidle' })
await p.evaluate(() => {
  localStorage.clear()
  localStorage.setItem('fsl.mode', 'learn')
})
await p.reload({ waitUntil: 'networkidle' })

await lesson('One big chip')
await settle()
await knob('Amount of logic').locator('input').fill('12')
await choose('How to build it', 'Chiplets')
await view('realistic')
await settle(1500)
await shot('01-chiplets-challenge')

await choose('How to build it', 'Stacked')
await view('temperature')
await settle(1500)
await shot('02-stack-heat')

await lesson('power from the back')
await settle()
await choose('Power delivery', 'Backside')
await view('voltage drop')
await settle(1500)
await shot('03-backside-power')

await p.locator('.lesson-item:has-text("The big picture")').click()
await p.waitForSelector('.lever')
await p.locator('.lever-head:has-text("Backside")').click()
await p.waitForTimeout(600)
await shot('04-big-picture')

await p.locator('.lesson-item:has-text("14A vs A14")').click()
await p.waitForSelector('.ref')
await p.waitForTimeout(600)
await shot('05-intel-14a-vs-tsmc-a14')
await p.locator('.refs').scrollIntoViewIfNeeded()
await p.waitForTimeout(400)
await shot('06-14a-a14-recipes')

await p.locator('.lesson-item:has-text("Your ideas")').click()
await p.locator('.idea-box textarea').fill('What if we put thin cooling layers between stacked chips?')
await p.locator('button:has-text("Review my idea")').click()
await p.waitForSelector('.proposal')
await p.waitForTimeout(800)
await shot('07-idea-review')

await p.keyboard.press('Escape')
await p.locator('header button:has-text("Lab")').click()
await p.waitForTimeout(2500)
await shot('08-lab-workbench')
await b.close()
console.log('wrote', OUT)
