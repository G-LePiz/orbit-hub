const vm = require('node:vm')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const store = new Map()
const sandbox = {
  loadPref: (k) => store.get(k),
  savePref: (k, v) => store.set(k, v),
  storageName: '',
  localStorage: { removeItem: (k) => store.delete(k) },
}
vm.runInNewContext(fs.readFileSync('web/scripts/fleet_stats.js', 'utf8'), sandbox)
const at = Math.floor(Date.now() / 1000)
for (const cpu of [14, 90]) sandbox.recordFleet('office', { at, cpu, memory: 40 })
sandbox.recordFleet('backup', { at, cpu: 17 })
sandbox.recordFleet('invalid', { at: at - 900, cpu: 22 })
assert.equal(sandbox.fleetPoints('office').length, 1)
assert.equal(sandbox.fleetAverage(sandbox.fleetPoints('office'), 1), 14)
assert.equal(sandbox.fleetAverage(sandbox.fleetPoints('office'), 3), null)
assert.equal(sandbox.fleetPoints('office', at + 604801).length, 0)
assert.equal(sandbox.fleetPoints('invalid').length, 0)
sandbox.forgetFleet('office')
assert.equal(sandbox.fleetPoints('office').length, 0)
assert.equal(sandbox.fleetPoints('backup').length, 1)
console.log('PASS fleet stats: device separation, deduplication, missing data, retention')
