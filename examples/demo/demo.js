// the peaks come from waveform-data-generator ahead of time (npm run
// demo-peaks), one file per setting: the package runs in Node.js, not here
import { Waveform } from './waveform-visualizer/index.js'

const find = id => document.getElementById(id)

const settings = find('settings')
const container = find('container')
const playButton = find('play')
const song = find('song')

const SONG_URL = './athena_karl_casey.mp3'
const SONG_NAME = 'athena_karl_casey.mp3'

// the defaults of generatePeaks: options with them are left out of the code
const DEFAULTS = { peaks: '200', method: 'average', channels: 'mix' }

// the look of the visualizer's own demo page, with the colors of this page
// (its css variables)
const LAYOUT = {
    waveHeightInPixel: 180,
    waveTopPercentage: 60,
    peakTopFillStyle: 'var(--upcoming-top)',
    peakBottomFillStyle: 'var(--upcoming-bottom)',
    peakTopProgressFillStyle: 'var(--played-top)',
    peakBottomProgressFillStyle: 'var(--played-bottom)',
    sharp: true,
}

// every generated peak gets a bar of its own, as wide as the page allows: the
// number of peaks is what this page is about (fitContainer would resample
// them to the width); sharp puts every bar on whole pixels of the screen
function layoutFor(peaks) {

    const peaksAmount = Array.isArray(peaks[0]) ? peaks[0].length : peaks.length
    const step = container.clientWidth / peaksAmount
    return { ...LAYOUT, peakWidthInPixel: step * 0.7, spaceWidthInPixel: step * 0.3 }

}

function formatTime(seconds) {

    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

}

// the peaks of the settings; an answer that comes after a newer setting
// gets dropped
let peaksRequest = 0

async function loadPeaks() {

    const { peaks, method, channels } = settings.elements
    const request = ++peaksRequest
    const response = await fetch(`./peaks/${peaks.value}-${method.value}-${channels.value}.json`)
    if (!response.ok) {
        throw new Error(`the peaks could not be loaded (${String(response.status)})`)
    }
    const result = await response.json()
    return request === peaksRequest ? result : undefined

}

// the player: the position is known before the song is, it only gets loaded
// when somebody plays it

const first = await loadPeaks()
const duration = first.duration
let shownPeaks = first.peaks
let seconds = duration * 0.37
let isLoaded = false
let frameRequest = 0

const waveform = new Waveform({
    canvasElement: find('waveform'),
    data: first.peaks,
    waveformClickCallback: (percent) => {
        seek(duration * percent / 100)
    },
})

waveform.setLayoutOptions(layoutFor(shownPeaks))
waveform.setDragToSeek(true)
waveform.setSlider({
    label: 'Seek',
    valueText: percent => `${formatTime(duration * percent / 100)} of ${formatTime(duration)}`,
})
document.documentElement.style.setProperty('--horizon', `${String(LAYOUT.waveTopPercentage)}%`)

function showProgress() {

    find('time').textContent = formatTime(seconds)
    waveform.draw(seconds / duration * 100)

}

function seek(newSeconds) {

    seconds = newSeconds

    if (isLoaded) {
        song.currentTime = seconds
    }

    showProgress()

}

function followSong() {

    // while the song seeks it can still report the previous position
    if (isLoaded && !song.seeking) {
        seconds = Math.min(duration, song.currentTime)
        showProgress()
    }

    if (!song.paused) {
        frameRequest = requestAnimationFrame(followSong)
    }

}

playButton.addEventListener('click', () => {

    if (!song.paused) {
        song.pause()
        return
    }

    if (seconds >= duration) {
        seek(0)
    }

    // not in the html: safari can load the song without being asked to
    if (!song.hasAttribute('src') || song.error !== null) {
        song.src = SONG_URL
    }

    find('song-error').textContent = ''
    // the error event tells when it does not work
    song.play().catch(() => { /* also when it gets paused before it is loaded */ })

})

song.addEventListener('loadedmetadata', () => {
    isLoaded = true
    song.currentTime = seconds
})

song.addEventListener('play', () => {
    playButton.textContent = 'Pause'
    cancelAnimationFrame(frameRequest)
    frameRequest = requestAnimationFrame(followSong)
})

song.addEventListener('pause', () => {
    playButton.textContent = 'Play'
})

// not when it gets played again: safari stops a song that starts while it is
// still on its way back from the end
song.addEventListener('ended', () => {
    seek(0)
})

song.addEventListener('error', () => {
    isLoaded = false
    song.pause()
    find('song-error').textContent = 'The song could not be loaded, press Play to try it again.'
})

// the code for the settings, options that have their default value are left out

function writeCode() {

    const { elements } = settings
    const changed = Object.keys(DEFAULTS).filter(name => elements[name].value !== DEFAULTS[name])
    const optionLines = changed.map(name => `    ${name}: ${name === 'peaks' ? elements[name].value : `'${elements[name].value}'`},`)

    find('code').textContent = [
        'import { generatePeaks } from \'waveform-data-generator\'',
        'import { builtinDecoder } from \'waveform-data-generator/builtin\'',
        '',
        `const result = await generatePeaks('${SONG_NAME}', {`,
        '    decoder: builtinDecoder(),',
        ...optionLines,
        '})',
        '',
        elements.channels.value === 'separate' ? '// a list of peaks per channel' : '// a list of peaks',
        'console.log(result.peaks)',
    ].join('\n')

    find('command').textContent = [
        'npx waveform-data-generator',
        SONG_NAME,
        '--decoder builtin',
        ...changed.map(name => `--${name} ${elements[name].value}`),
    ].join(' ')

}

const systemTheme = matchMedia('(prefers-color-scheme: dark)')

function applyTheme() {

    document.documentElement.dataset.theme = settings.elements.theme.value || (systemTheme.matches ? 'dark' : 'light')

}

async function applyPeaks() {

    writeCode()

    try {
        const result = await loadPeaks()
        // a newer setting is on its way
        if (result === undefined) {
            return
        }
        find('peaks-error').textContent = ''
        // separate channels: a list per channel, the visualizer draws them in stereo
        shownPeaks = result.peaks
        waveform.setWaveData(shownPeaks)
        waveform.setLayoutOptions(layoutFor(shownPeaks))
        showProgress()
    } catch {
        find('peaks-error').textContent = 'These peaks could not be loaded, choose the setting again to try it again.'
    }

}

settings.addEventListener('input', (event) => {
    if (event.target.name === 'theme') {
        applyTheme()
    } else {
        void applyPeaks()
    }
})
settings.addEventListener('submit', (event) => {
    event.preventDefault()
})
systemTheme.addEventListener('change', applyTheme)

find('copy').addEventListener('click', async () => {

    const button = find('copy')

    try {
        await navigator.clipboard.writeText(find('code').textContent)
        button.textContent = 'Copied'
    } catch {
        // the browser does not allow it: select the code instead
        getSelection().selectAllChildren(find('code'))
        button.textContent = 'Selected, copy it now'
    }

    setTimeout(() => {
        button.textContent = 'Copy code'
    }, 2000)

})

// a new width of the page: new widths of the bars
new ResizeObserver(() => {
    waveform.setLayoutOptions(layoutFor(shownPeaks))
    showProgress()
}).observe(container)

find('duration').textContent = formatTime(duration)
applyTheme()
writeCode()
showProgress()
