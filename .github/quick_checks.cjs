const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const noop = () => {}
function catalog(admin, monitoring, owner = false) {
  const context = {
    admin,
    monitoring,
    viewer: monitoring && !admin,
    account: { dbOwner: owner },
    data: { containers: [{ name: 'private' }] },
    order: [0],
    apps: [['File Station']],
    pageTitles: ['홈', '앱'],
    canUseMenu: () => admin,
    loadPref: () => null,
    document: { addEventListener: noop },
    $: () => ({}),
    icon: noop,
    openSettings: noop,
    edit: noop,
    healthCenter: noop,
    showTimeline: noop,
    healthSettings: noop,
    brandEditor: noop,
    openUpdate: noop,
    showChanges: noop,
    noticeSettings: noop,
    databasePanel: noop,
  }
  vm.runInNewContext(fs.readFileSync('web/scripts/quick.js', 'utf8'), context)
  const entries = context.quickCatalog()
  const ids = new Set(entries.map((x) => x.id))
  assert.equal(ids.size, entries.length)
  assert(ids.has('app:0'))
  assert.equal(ids.has('cpu'), monitoring)
  for (const id of ['disk', 'docker:private', 'timeline', 'accounts', 'brand', 'backup'])
    assert.equal(ids.has(id), admin)
  assert.equal(ids.has('database'), owner)
}
catalog(false, false)
catalog(false, true)
catalog(true, true)
catalog(true, true, true)
console.log('PASS search catalog and privilege boundaries')
