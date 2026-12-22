import {readFileSync, writeFileSync} from 'node:fs'
import {verifyCatalog} from '../lib/catalog.mjs'

const read = name => readFileSync(new URL('../dashboard/' + name, import.meta.url), 'utf8')
const data = JSON.stringify(verifyCatalog()).replaceAll('<', '\\u003c')
const html = read('index.html')
  .replace('/*STYLE*/', () => read('style.css'))
  .replace('/*APP*/', () => read('app.js'))
  .replace('/*DATA*/', () => data)
const output = new URL('../dist/dashboard.html', import.meta.url)
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== html) throw new Error('dashboard out of date')
} else writeFileSync(output, html)
