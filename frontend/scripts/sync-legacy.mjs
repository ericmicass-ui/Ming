// static/js/*.js is the single source of truth for the legacy controller.
// Vite serves/copies frontend/public/legacy/*.js, so keep it generated from the source before dev/build.
import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const from = resolve(here, '../../static/js')
const to = resolve(here, '../public/legacy')
mkdirSync(to, { recursive: true })
for (const file of ['utils.js', 'storage.js', 'app.js']) copyFileSync(resolve(from, file), resolve(to, file))
console.log('legacy scripts synchronised from static/js')
