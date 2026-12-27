const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = (file) => fs.readFileSync('web/scripts/' + file + '.js', 'utf8')
const rules = { clockText: () => '12:00', size: (n) => n + ' B' }
vm.runInNewContext(source('docker') + '\n' + source('diagnosis_rules'), rules)
const status = {
  time: 100000,
  measured: 99990,
  containers: [
    { name: 'a', state: 'running', cpu: '11%', memory: '1GiB' },
    { name: 'b', state: 'running', cpu: '95%', memory: '500MiB' },
    { name: 'dead', state: 'exited', cpu: '100%', memory: '2GiB' },
  ],
  volume1: [70, 100],
}
const ctx = {
  admin: true,
  status,
  tasks: [
    { name: 'abc', status: '지연' },
    { name: 'xyz', status: '실패' },
  ],
}
const plan = (key, reason = '', context = ctx) =>
  rules.diagnosticPlan({ level: 1, key, reason }, context)
assert.equal(plan('cpu').related.name, 'b')
assert.equal(plan('memory').related.name, 'a')
assert.equal(plan('cpu', '', { ...ctx, admin: false }).related, undefined)
assert.equal(plan('memory', '', { ...ctx, status: null }).related, undefined)
for (const measured of [0, 99849, 100006]) {
  assert.equal(plan('cpu', '', { ...ctx, status: { ...status, measured } }).related, undefined)
}
assert.match(plan('volume1').evidence, /30 B/)
assert.match(plan('ops:backup').evidence, /xyz/)
assert.match(plan('ops:service:tls:test').check, /만료일/)
assert.match(plan('ops:service:test').check, /응답 코드/)
for (const key of ['app:a', 'ops:backup', 'ops:service:test', 'ops:login']) {
  assert.equal(plan(key, '', { ...ctx, admin: false }), null)
}
assert.equal(plan('smart:2', '보류', { ...ctx, admin: false }).action, undefined)
assert.match(plan('smart:2', '보류').check, /재검사/)
assert.match(plan('smart:2:199').check, /CRC/)
assert.match(plan('app:a', '재시작').check, /직전/)
assert.match(plan('app:a', '비정상 종료').check, /종료 코드/)
assert.match(plan('app:a', '상태 검사').check, /포트/)
assert.equal(rules.diagnosticPlan({ key: 'cpu', level: 0 }, ctx), null)
const alert = { key: 'cpu', level: 2, start: 99900, time: 99980 }
const events = [
  alert,
  { ...alert, level: 1, time: 99900 },
  { ...alert, start: 96000 },
  { ...alert, start: 13600 },
  { ...alert, start: 99000, level: 0 },
  { ...alert, key: 'memory', start: 95000 },
]
assert.equal(rules.recentIncidents(alert, { ...ctx, events }), 2)
console.log('PASS diagnosis rules, visibility, freshness and incident counts')
