// the single entry point of the tests: node.js 20's test runner has no glob
// support, so every test file gets imported here
import './errors.test.js'
import './format.test.js'
import './input.test.js'
import './peaks.test.js'
import './generate.test.js'
import './builtin.test.js'
import './wav-stream.test.js'
import './ffmpeg.test.js'
import './cli.test.js'
import './package.test.js'
