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
vm.runInNewContext(fs.readFileSync('web/scripts/fleet_report.js', 'utf8'), sandbox)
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
sandbox.fleetChange('office', '알림 없음', 0)
assert.equal(sandbox.fleetHistory('office').length, 0)
sandbox.fleetChange('office', '주의 1', 1)
sandbox.fleetChange('office', '주의 1', 1)
sandbox.fleetChange('office', '정상 복구', 0)
assert.equal(sandbox.fleetHistory('office').length, 2)
assert.equal(sandbox.fleetHistory('office')[0].level, 0)
assert.equal(sandbox.fleetHistory('office', at + 604805).length, 0)
for (let i = 0; i < 110; i++) sandbox.fleetChange('backup', '주의 ' + i, 1)
assert.equal(sandbox.fleetHistory('backup').length, 100)
sandbox.forgetFleet('office')
assert.equal(sandbox.fleetHistory('office').length, 0)
console.log('PASS fleet event transitions and retention')
// Simulate a month of observation, including missing samples and a full browser store.
const fake = { now: () => clock * 1000 }
let clock = 1800000000
sandbox.Date = fake
for (let i = 0; i < 30 * 144; i++) {
  sandbox.recordFleet('long', { at: clock, cpu: i % 101, memory: 42 })
  clock += 600
}
const bounded = sandbox.fleetPoints('long', clock - 1)
assert.equal(bounded.length, 1008)
assert.equal(sandbox.fleetAverage(bounded, 2), 42)
assert(bounded.every((row, i) => !i || bounded[i - 1][0] < row[0]))
store.set('fleet.points.1.damaged', '[null,false,{},[1,2]]')
assert.equal(sandbox.fleetPoints('damaged').length, 0)
sandbox.savePref = () => {
  throw new Error('quota')
}
sandbox.recordFleet('full', { at: clock, cpu: 16 })
assert.equal(sandbox.fleetPoints('full').length, 0)
console.log('PASS 30 simulated days, damaged preferences, storage full')
