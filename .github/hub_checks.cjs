const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const button = { querySelector: () => ({}), setAttribute() {} }
const context = {
  URL,
  location: { origin: 'https://home.example.org' },
  $: () => button,
  loadPref: () => '{',
}
vm.runInNewContext(fs.readFileSync('web/scripts/hubs.js', 'utf8'), context)
assert.equal(button.hidden, true)
for (const value of [
  'http://remote.example.org',
  'https://home.example.org:443/',
  'https://user@remote.example.org',
  'https://remote.example.org/path',
  'https://remote.example.org?x',
  'https://remote.example.org#hash',
  null,
]) {
  assert.equal(context.hubOrigin(value), '')
}
context.loadPref = () =>
  JSON.stringify({
    local: ' Home ',
    links: [
      null,
      { name: 'Office', origin: 'https://Office.example.org:443/' },
      { name: 'Duplicate', origin: 'https://office.example.org' },
      { name: 'Backup', origin: 'https://backup.example.org:8443' },
    ],
  })
const directory = context.readHubs()
assert.equal(directory.local, 'Home')
assert.deepEqual(
  Array.from(directory.links, (row) => row.origin),
  ['https://office.example.org', 'https://backup.example.org:8443'],
)
console.log('PASS NAS directory validation and normalization')
