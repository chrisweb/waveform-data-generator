// the demo page in real browsers: npm run test-demo (builds .demo-build first).
// Not part of npm test: it needs the browsers of Playwright
// (npx playwright install chromium firefox webkit)
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import sirv from 'sirv'

const DEMO_DIRECTORY = fileURLToPath(new URL('../../.demo-build/', import.meta.url))
const BROWSERS = { chromium, firefox, webkit }

// a real server: webkit does not let playwright answer the requests of an audio
// element, and a browser asks for parts of a song when it seeks in it
const files = sirv(DEMO_DIRECTORY)
let missingPeaks = ''
let songRequests = 0
let origin = ''

const server = createServer((request, response) => {
    const notFound = () => {
        response.writeHead(404).end()
    }
    if (request.url.endsWith('.mp3')) {
        songRequests++
    }
    if (missingPeaks !== '' && request.url.endsWith(missingPeaks)) {
        notFound()
    } else {
        files(request, response, notFound)
    }
})

before(async () => {
    await new Promise((resolve) => {
        server.listen(0, '127.0.0.1', resolve)
    })
    origin = `http://127.0.0.1:${String(server.address().port)}`
})

after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => {
        server.close(resolve)
    })
})

/** The peaks the page loads for a setting, from the files of the page. */
async function peaksFile(name) {
    return JSON.parse(await readFile(new URL(`../../examples/demo/peaks/${name}.json`, import.meta.url), 'utf8'))
}

// opens the demo page; errors: of the page and the console, requests: the ones
// to other servers
async function openDemo(browser, contextOptions = {}) {
    const context = await browser.newContext(contextOptions)
    const page = await context.newPage()
    const errors = []
    const requests = []
    page.on('pageerror', (error) => {
        errors.push(String(error))
    })
    page.on('console', (message) => {
        if (message.type() === 'error' || (message.type() === 'warning' && !message.text().startsWith('Canvas2D:'))) {
            errors.push(message.text())
        }
    })
    page.on('request', (request) => {
        if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) {
            requests.push(request.url())
        }
    })
    await page.goto(`${origin}/`)
    // the machines of the CI have no audio output, firefox only plays without
    // one when the sound is off
    await page.evaluate(() => {
        document.getElementById('song').muted = true
    })
    return { context, page, errors, requests }
}

// the bars of the waveform in the row of pixels just above its line
function barsAboveTheLine(page) {
    return page.evaluate(() => {
        const canvas = document.getElementById('waveform')
        const y = Math.round(canvas.height * 0.6) - 1
        const { data } = canvas.getContext('2d').getImageData(0, y, canvas.width, 1)
        let bars = 0
        let inBar = false
        for (let x = 0; x < canvas.width; x++) {
            const painted = data[(x * 4) + 3] !== 0
            if (painted && !inBar) {
                bars++
            }
            inBar = painted
        }
        return bars
    })
}

const names = (process.env.PLAYWRIGHT_BROWSERS ?? 'chromium,firefox,webkit').split(',')

for (const name of names) {

    describe(`demo page in ${name}`, () => {

        let browser

        before(async () => {
            browser = await BROWSERS[name].launch()
        })

        after(async () => {
            await browser.close()
        })

        test('shows the peaks of the song, without loading the song and without other servers', async () => {
            songRequests = 0
            const { context, page, errors, requests } = await openDemo(browser)
            await page.locator('#duration', { hasText: '3:31' }).waitFor()
            // 200 peaks, every one of them a bar of its own
            const defaults = await peaksFile('200-average-mix')
            assert.equal(await barsAboveTheLine(page), defaults.peaks.filter(peak => peak > 0).length)
            assert.equal(await page.locator('#command').textContent(), 'npx waveform-data-generator athena_karl_casey.mp3 --decoder builtin')
            const code = await page.locator('#code').textContent()
            assert.match(code, /generatePeaks\('athena_karl_casey\.mp3', \{\n {4}decoder: builtinDecoder\(\),\n\}\)/)
            assert.deepEqual(errors, [])
            assert.deepEqual(requests, [])
            assert.equal(songRequests, 0)
            await context.close()
        })

        test('every setting shows its own peaks and its own code', async () => {
            const { context, page, errors } = await openDemo(browser)
            await page.locator('#duration', { hasText: '3:31' }).waitFor()
            const loaded = page.waitForResponse(response => response.url().endsWith('/peaks/50-rms-separate.json'))
            await page.selectOption('[name="method"]', 'rms')
            await page.selectOption('[name="channels"]', 'separate')
            await page.selectOption('[name="peaks"]', '50')
            await loaded
            // the left channel above the line
            const left = (await peaksFile('50-rms-separate')).peaks[0]
            await page.waitForFunction((bars) => {
                const canvas = document.getElementById('waveform')
                return canvas.width > 0 && bars > 0
            }, left.length)
            assert.equal(await barsAboveTheLine(page), left.filter(peak => peak > 0).length)
            const code = await page.locator('#code').textContent()
            assert.match(code, / {4}peaks: 50,\n {4}method: 'rms',\n {4}channels: 'separate',\n/)
            assert.match(code, /a list of peaks per channel/)
            assert.equal(await page.locator('#command').textContent(), 'npx waveform-data-generator athena_karl_casey.mp3 --decoder builtin --peaks 50 --method rms --channels separate')
            assert.deepEqual(errors, [])
            await context.close()
        })

        test('says so when the peaks of a setting can not be loaded', async () => {
            const { context, page } = await openDemo(browser)
            await page.locator('#duration', { hasText: '3:31' }).waitFor()
            missingPeaks = '/peaks/400-average-mix.json'
            try {
                await page.selectOption('[name="peaks"]', '400')
                await page.locator('#peaks-error', { hasText: 'could not be loaded' }).waitFor()
            } finally {
                missingPeaks = ''
            }
            // the next setting works again
            await page.selectOption('[name="peaks"]', '100')
            // the message is gone (an empty paragraph is no visible element)
            await page.waitForFunction(() => document.getElementById('peaks-error').textContent === '')
            await context.close()
        })

        test('credits the song, and links the other two projects', async () => {
            const { context, page } = await openDemo(browser)
            const credit = page.locator('#credit')
            assert.match(await credit.textContent(), /Music by Karl Casey @ White Bat Audio: Athena, CC BY 4\.0, converted to a smaller file\./)
            assert.equal(await credit.locator('a').first().getAttribute('href'), 'https://karlcasey.bandcamp.com/track/athena')
            assert.equal(await credit.locator('a[rel="license"]').getAttribute('href'), 'https://creativecommons.org/licenses/by/4.0/')
            const projects = await page.locator('.projects a').evaluateAll(links => links.map(link => link.href))
            // the repository and the demo page of each one
            assert.deepEqual(projects, ['https://github.com/chrisweb/waveform-visualizer', 'https://chrisweb.github.io/waveform-visualizer/', 'https://github.com/chrisweb/web-audio-api-player', 'https://chrisweb.github.io/web-audio-api-player/'])
            await context.close()
        })

        test('loads and plays the song when somebody presses Play', async () => {
            songRequests = 0
            const { context, page, errors } = await openDemo(browser)
            const start = await page.locator('#time').textContent()
            await page.locator('#play').click()
            await page.locator('#play', { hasText: 'Pause' }).waitFor()
            await page.waitForFunction(time => document.getElementById('time').textContent !== time, start)
            assert.ok(songRequests > 0)
            await page.locator('#play').click()
            await page.locator('#play', { hasText: 'Play' }).waitFor()
            assert.deepEqual(errors, [])
            await context.close()
        })

        test('seeks where somebody clicks, before the song is loaded', async () => {
            const { context, page } = await openDemo(browser)
            await page.locator('#duration', { hasText: '3:31' }).waitFor()
            const box = await page.locator('#waveform').boundingBox()
            await page.mouse.click(box.x + (box.width / 2), box.y + (box.height / 2))
            // the middle of 3:31
            await page.locator('#time', { hasText: /^1:4[45]$/ }).waitFor()
            await context.close()
        })

        test('copies the code, or selects it where the browser does not allow it', async () => {
            const { context, page } = await openDemo(browser, name === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {})
            await page.locator('#copy').click()
            await page.locator('#copy', { hasText: /^(Copied|Selected, copy it now)$/ }).waitFor()
            await context.close()
        })

        test('follows the theme the visitor chooses', async () => {
            const { context, page } = await openDemo(browser, { colorScheme: 'light' })
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
            await page.selectOption('[name="theme"]', 'dark')
            assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark')
            await context.close()
        })

    })

}
