// Records one browser video per demo scene, each held for its narration length.
// Usage: node demo/record.mjs <build-dir> [scene ...]   (expects <build-dir>/durations.json)
import { readFileSync, renameSync, writeFileSync } from 'fs'
import { chromium } from 'playwright-core'

const BUILD = process.argv[2]
const only = process.argv.slice(3)
const URL = process.env.FSL_URL || 'http://127.0.0.1:8765/'
const W = 1600
const H = 900
const durations = JSON.parse(readFileSync(`${BUILD}/durations.json`, 'utf8'))
const ideaReply = JSON.parse(readFileSync(`${BUILD}/idea_reply.json`, 'utf8'))

// A visible cursor with a click ripple, since headless recordings have none.
const CURSOR = () => {
  const install = () => {
    if (document.getElementById('demo-cursor')) return
    const c = document.createElement('div')
    c.id = 'demo-cursor'
    c.style.cssText =
      'position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px);transition:none'
    c.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 13.8 L10.5 20 L13 19 L10 12.8 L16 12.8 Z" fill="white" stroke="black" stroke-width="1.3"/></svg>'
    document.body.appendChild(c)
    addEventListener('mousemove', (e) => {
      c.style.left = e.clientX + 'px'
      c.style.top = e.clientY + 'px'
    })
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div')
      r.style.cssText = `position:fixed;left:${e.clientX - 16}px;top:${e.clientY - 16}px;width:32px;height:32px;border-radius:50%;border:2px solid #4fa3ff;z-index:2147483646;pointer-events:none;transition:all .45s ease-out;opacity:1`
      document.body.appendChild(r)
      requestAnimationFrame(() => {
        r.style.transform = 'scale(1.8)'
        r.style.opacity = '0'
      })
      setTimeout(() => r.remove(), 500)
    })
  }
  if (document.body) install()
  else addEventListener('DOMContentLoaded', install)
}

function helpers(p, t0) {
  let mx = W / 2
  let my = H / 2
  const settle = async (ms = 600) => {
    await p.waitForTimeout(300)
    await p.waitForSelector('.sim-busy', { state: 'detached', timeout: 60000 }).catch(() => {})
    await p.waitForTimeout(ms)
  }
  const moveTo = async (x, y, steps = 24) => {
    await p.mouse.move(x, y, { steps })
    mx = x
    my = y
  }
  const hover = async (loc) => {
    await loc.scrollIntoViewIfNeeded()
    const b = await loc.boundingBox()
    await moveTo(b.x + b.width / 2, b.y + b.height / 2)
  }
  const click = async (loc) => {
    await hover(loc)
    await p.waitForTimeout(120)
    await p.mouse.down()
    await p.mouse.up()
  }
  const knob = (label) => p.locator(`.learn .knob:has(.knob-label:has-text("${label}"))`)
  const choose = async (label, opt) => click(knob(label).locator(`button:has-text("${opt}")`).first())
  const slide = async (label, value) => {
    const input = knob(label).locator('input[type=range]')
    const b = await input.boundingBox()
    const [min, max] = await input.evaluate((e) => [parseFloat(e.min), parseFloat(e.max)])
    const x = b.x + ((value - min) / (max - min)) * b.width
    await hover(input)
    await p.mouse.down()
    await moveTo(x, b.y + b.height / 2, 30)
    await p.mouse.up()
    await input.fill(String(value))
  }
  const lesson = async (title) => click(p.locator(`.lesson-item:has-text("${title}")`).first())
  const at = async (sec) => {
    const wait = t0() + sec * 1000 - Date.now()
    if (wait > 0) await p.waitForTimeout(wait)
  }
  const scroll = async (sel, dy, steps = 12) => {
    const loc = p.locator(sel).first()
    const b = await loc.boundingBox()
    await moveTo(b.x + b.width * 0.6, b.y + Math.min(b.height, H) * 0.5, 10)
    for (let i = 0; i < steps; i++) {
      await p.mouse.wheel(0, dy / steps)
      await p.waitForTimeout(40)
    }
  }
  const orbit = async (dx, dy = 0) => {
    const b = await p.locator('.learn-stage canvas, main canvas').filter({ visible: true }).first().boundingBox()
    await moveTo(b.x + b.width * 0.5, b.y + b.height * 0.45, 10)
    await p.mouse.down()
    await moveTo(b.x + b.width * 0.5 + dx, b.y + b.height * 0.45 + dy, 50)
    await p.mouse.up()
  }
  return { settle, moveTo, hover, click, knob, choose, slide, lesson, at, scroll, orbit, mouse: () => [mx, my] }
}

// Each scene: setup() runs before the clip starts (trimmed), play() is timed against the narration.
const SCENES = {
  '00-title': {
    setup: async ({ lesson, settle }) => {
      await lesson('inside a chip')
      await settle(1200)
    },
    play: async ({ at, orbit, hover, p }) => {
      await at(1.5)
      await orbit(-160, 10)
      await at(7)
      await hover(p.locator('.lesson-nav .lesson-item').nth(4))
      await at(10)
      await hover(p.locator('.lesson-nav .lesson-item:has-text("The big picture")'))
      await at(13)
      await orbit(140, -20)
    },
  },
  '01-heat': {
    setup: async ({ lesson, settle, p }) => {
      await lesson('Where does the heat go')
      await settle()
      await p.locator('.learn .view-toolbar button:has-text("temperature")').click()
      await settle()
    },
    play: async ({ at, choose, settle, hover, p }) => {
      await at(6)
      await choose('Cooling', 'Laptop')
      await settle(400)
      await at(10.5)
      await choose('Cooling', 'Tower')
      await settle(300)
      await choose('Thermal paste', 'Liquid metal')
      await settle(300)
      await at(17)
      await hover(p.locator('.heatpath').first())
    },
  },
  '02-node': {
    setup: async ({ lesson, settle, p }) => {
      await lesson('better transistors')
      await settle()
      await p.locator('.learn .view-toolbar button:has-text("temperature")').click()
      await settle()
    },
    play: async ({ at, choose, settle, hover, p }) => {
      await at(5)
      await choose('Transistor generation', '2 nm')
      await settle(400)
      await at(10)
      await hover(p.locator('.challenge'))
      await at(14)
      await hover(p.locator('.learn-strip .gauge').nth(1))
    },
  },
  '03-arch': {
    setup: async ({ lesson, settle, p }) => {
      await lesson('One big chip')
      await settle()
      await p.locator('.learn .view-toolbar button:has-text("realistic")').click()
      await settle()
    },
    play: async ({ at, slide, choose, settle, hover, p }) => {
      await at(4)
      await slide('Amount of logic', 12)
      await choose('How to build it', 'One big die')
      await settle(300)
      await hover(p.locator('.learn-strip'))
      await at(12)
      await choose('How to build it', 'Chiplets')
      await settle(300)
      await hover(p.locator('.challenge'))
      await at(22)
      await p.locator('.learn .view-toolbar button:has-text("temperature")').click()
      await choose('How to build it', 'Stacked')
      await settle(300)
    },
  },
  '04-backside': {
    setup: async ({ lesson, settle, p }) => {
      await lesson('power from the back')
      await settle()
      await p.locator('.learn .view-toolbar button:has-text("voltage drop")').click()
      await settle()
    },
    play: async ({ at, choose, settle, p }) => {
      await at(5)
      await choose('Power delivery', 'Backside')
      await settle(300)
      await at(10.5)
      await p.locator('.learn .view-toolbar button:has-text("temperature")').click()
      await at(13)
      await choose('Thermal paste', 'Liquid metal')
      await settle(300)
    },
  },
  '05-landscape': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("The big picture")').click()
      await p.waitForSelector('.lever')
      await p.locator('.lever-head:has-text("Backside")').click()
      await p.waitForTimeout(500)
    },
    play: async ({ at, scroll, click, p }) => {
      await at(3)
      await scroll('.landscape', 520, 20)
      await at(8)
      await click(p.locator('.lever-head:has-text("Co-packaged")'))
      await p.waitForTimeout(300)
      await p.locator('.lever.open').scrollIntoViewIfNeeded()
      await at(13)
      await scroll('.landscape', 260, 10)
    },
  },
  '06-realworld': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("14A vs A14")').click()
      await p.waitForSelector('.ref')
      await p.waitForTimeout(500)
    },
    play: async ({ at, scroll, hover, p }) => {
      await at(4)
      await hover(p.locator('.tbl.compare tr:has-text("Backside")'))
      await at(9)
      await hover(p.locator('.tbl.compare tr:has-text("High-NA")'))
      await at(13)
      await scroll('.landscape', 560, 24)
      await hover(p.locator('.ref-intel .band').nth(1))
      await at(18)
      await hover(p.locator('.ref-tsmc .band').nth(1))
    },
  },
  '07-ideas': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("Your ideas")').click()
      await p.waitForSelector('.idea-box')
      await p.waitForTimeout(400)
    },
    play: async ({ at, click, settle, p }) => {
      await at(1.5)
      await click(p.locator('.idea-box textarea'))
      await p.locator('.idea-box textarea').pressSequentially('What if we put thin cooling layers between stacked chips?', { delay: 28 })
      await at(5.5)
      await click(p.locator('button:has-text("Review my idea")'))
      await p.waitForSelector('.proposal')
      await p.waitForTimeout(600)
      await at(12)
      const btn = p.locator('.proposal button:has-text("Try it in the sandbox")').first()
      await btn.scrollIntoViewIfNeeded()
      await click(btn)
      await p.waitForTimeout(500)
      await p.keyboard.press('Escape')
      await settle(300)
    },
  },
  '08-lab': {
    setup: async ({ p }) => {
      await p.locator('header button:has-text("Lab")').click()
      await p.waitForTimeout(1800)
    },
    play: async ({ at, orbit, hover, p }) => {
      await at(1.5)
      await orbit(-200, 20)
      await at(5)
      await hover(p.locator('main aside.left').first())
      await at(9)
      await orbit(160, -30)
    },
  },
  '09-close': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("The big picture")').click()
      await p.waitForSelector('.lever')
    },
    play: async ({ at, scroll }) => {
      await at(1)
      await scroll('.landscape', 300, 30)
    },
  },
  // ~75 s cut for social feeds (demo/narration-short.tsv)
  's1-intro': {
    setup: async ({ lesson, settle }) => {
      await lesson('inside a chip')
      await settle(1200)
    },
    play: async ({ at, orbit }) => {
      await at(1)
      await orbit(-170, 10)
      await at(6.5)
      await orbit(120, -15)
    },
  },
  's2-arch': {
    setup: async ({ lesson, settle, choose, p, knob }) => {
      await lesson('One big chip')
      await settle()
      await knob('Amount of logic').locator('input').fill('12')
      await choose('How to build it', 'One big die')
      await p.locator('.learn .view-toolbar button:has-text("realistic")').click()
      await settle(1200)
    },
    play: async ({ at, choose, settle, hover, p }) => {
      await at(3.6)
      await hover(p.locator('.learn-strip .gauge').nth(1))
      await at(6.6)
      await choose('How to build it', 'Chiplets')
      await settle(200)
      await at(9.6)
      await hover(p.locator('.challenge'))
      await at(13.2)
      await p.locator('.learn .view-toolbar button:has-text("temperature")').click()
      await choose('How to build it', 'Stacked')
      await settle(200)
      await hover(p.locator('.learn-strip .gauge').first())
    },
  },
  's3-landscape': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("The big picture")').click()
      await p.waitForSelector('.lever')
      await p.waitForTimeout(500)
    },
    play: async ({ at, scroll, click, p }) => {
      await at(1.5)
      await scroll('.landscape', 420, 16)
      await at(5)
      await click(p.locator('.lever-head:has-text("Co-packaged")'))
      await p.waitForTimeout(250)
      await p.locator('.lever.open').scrollIntoViewIfNeeded()
    },
  },
  's4-realworld': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("14A vs A14")').click()
      await p.waitForSelector('.ref')
      await p.waitForTimeout(500)
    },
    play: async ({ at, hover, p }) => {
      await at(1)
      await hover(p.locator('.tbl.compare th:has-text("Intel 14A")'))
      await at(2.6)
      await hover(p.locator('.tbl.compare th:has-text("TSMC A14")'))
      await at(7.9)
      await hover(p.locator('.tbl.compare tr:has-text("Backside")'))
      await at(9.9)
      await hover(p.locator('.tbl.compare tr:has-text("High-NA")'))
      await at(12.4)
      await hover(p.locator('.tbl.compare tr:has-text("High-NA") td').nth(2))
    },
  },
  's5-ideas': {
    setup: async ({ p }) => {
      await p.locator('.lesson-item:has-text("Your ideas")').click()
      await p.waitForSelector('.idea-box')
      await p.locator('.idea-box textarea').fill('What if we put thin cooling layers between stacked chips?')
      await p.waitForTimeout(300)
    },
    play: async ({ at, click, settle, p }) => {
      await at(0.5)
      await click(p.locator('button:has-text("Review my idea")'))
      await p.waitForSelector('.proposal')
      await at(6.2)
      const btn = p.locator('.proposal button:has-text("Try it in the sandbox")').first()
      await btn.scrollIntoViewIfNeeded()
      await click(btn)
      await p.waitForTimeout(400)
      await p.keyboard.press('Escape')
      await settle(200)
    },
  },
  's6-close': {
    setup: async ({ lesson, settle, choose, p, knob }) => {
      await lesson('One big chip')
      await settle()
      await knob('Amount of logic').locator('input').fill('12')
      await choose('How to build it', 'Chiplets')
      await p.locator('.learn .view-toolbar button:has-text("realistic")').click()
      await settle(1200)
    },
    play: async ({ at, orbit }) => {
      await at(0.8)
      await orbit(-240, 15)
    },
  },
}

const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--hide-scrollbars'] })
const providers = await (await fetch(new globalThis.URL('/api/assistant/providers', URL))).json()

for (const [id, dur] of Object.entries(durations)) {
  if (only.length && !only.includes(id)) continue
  const scene = SCENES[id]
  if (!scene) throw new Error(`no scene script for ${id}`)
  const ctx = await b.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${BUILD}/raw`, size: { width: W, height: H } } })
  const start = Date.now()
  const p = await ctx.newPage()
  await p.addInitScript(CURSOR)
  // The recording shows the built-in analyst so no design data is sent to a cloud model.
  await p.route('**/api/assistant/providers*', (r) => r.fulfill({ json: { ...providers, settings: { ...providers.settings, provider: 'offline' } } }))
  await p.route('**/api/assistant/chat', (r) => r.fulfill({ json: ideaReply }))
  await p.goto(URL, { waitUntil: 'networkidle' })
  await p.evaluate(() => {
    localStorage.clear()
    localStorage.setItem('fsl.mode', 'learn')
  })
  await p.reload({ waitUntil: 'networkidle' })
  let t0 = 0
  const h = helpers(p, () => t0)
  await scene.setup({ ...h, p })
  await h.moveTo(W * 0.55, H * 0.5, 1)
  await p.waitForTimeout(400)
  t0 = Date.now()
  const offset = (t0 - start) / 1000
  await scene.play({ ...h, p })
  await h.at(dur + 1.4)
  await ctx.close()
  renameSync(await p.video().path(), `${BUILD}/${id}.webm`)
  writeFileSync(`${BUILD}/${id}.offset`, offset.toFixed(3))
  console.log(`${id}: ${dur.toFixed(1)}s narration, trim ${offset.toFixed(1)}s`)
}
await b.close()
