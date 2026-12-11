// Burns light captions into a video: each cue is rendered to a transparent PNG and overlaid for its time span.
// Usage: node demo/captions.mjs <build-dir> <in.mp4> <out.mp4>   (expects <build-dir>/captions.json)
import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync } from 'fs'
import { chromium } from 'playwright-core'

const [BUILD, IN, OUT] = process.argv.slice(2)
const cues = JSON.parse(readFileSync(`${BUILD}/captions.json`, 'utf8'))
const dir = `${BUILD}/caps`
mkdirSync(dir, { recursive: true })

const b = await chromium.launch({ channel: 'chrome', headless: true })
const p = await b.newPage({ viewport: { width: 1600, height: 200 } })
for (const [i, c] of cues.entries()) {
  await p.setContent(`<html><body style="margin:0;background:transparent">
    <span id="c" style="display:inline-block;font:500 27px/1.25 -apple-system,'SF Pro Text','Helvetica Neue',sans-serif;
      color:rgba(255,255,255,.96);background:rgba(8,10,14,.58);padding:5px 14px 6px;border-radius:9px;letter-spacing:.1px;
      text-shadow:0 1px 2px rgba(0,0,0,.35)">${c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span></body></html>`)
  await p.locator('#c').screenshot({ path: `${dir}/${i}.png`, omitBackground: true })
}
await b.close()

const inputs = cues.flatMap((_, i) => ['-i', `${dir}/${i}.png`])
let chain = ''
let last = '0:v'
cues.forEach((c, i) => {
  const out = i === cues.length - 1 ? 'v' : `v${i}`
  chain += `[${last}][${i + 1}:v]overlay=x=(W-w)/2:y=H-h-18:enable='between(t,${c.start},${c.end})'[${out}];`
  last = out
})
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', IN, ...inputs, '-filter_complex', chain.slice(0, -1), '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'copy', '-movflags', '+faststart', OUT], { stdio: 'inherit' })
console.log(`burned ${cues.length} captions into ${OUT}`)
