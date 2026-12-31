import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ALL, filterRecords, periodChoices, rareChoices, rareParent, searchEntry } from '../src/handbook/data.js'
import { filterCards, getCatalogue, setOnlineCatalogue } from '../../miniprogram/app/lib/catalog.js'
import { bundledRecords } from '../../miniprogram/app/lib/tool-data.js'
import { createPetFilter, rareField, shinyPeriods } from '../../miniprogram/app/lib/shiny.js'
import { breeders } from '../../miniprogram/app/tools/breeding.js'

const data = JSON.parse(readFileSync(new URL('../../handbook_data.json', import.meta.url)))
const byId = new Map(data.records.map(record => [record.id, record]))
const index = data.records.map(record => searchEntry(record, byId))
const offline = getCatalogue(false)
const online = setOnlineCatalogue(data, 'test')
const candidates = breeders(bundledRecords())
const family = new Set(['火红尾', '雅丹鬃', '云梦豚', '长江豚', '呆呆铃', '跳跳铃', '铃兰夫人'])
const bosses = {
  S1: ['奇丽果', '恶魔狼王', '雪影冰灵', '风暴酷拉', '暗夜颅主'],
  S2: ['恶魔男爵', '幻影荆棘', '彩虹独角兽'],
  S3: ['千棘海针', '千棘海针（磨损的样子）', '高帽鹬者'],
  S4: ['黑猫密探', '奇梦咪', '满月砣（上弦的样子）', '满月砣（下弦的样子）'],
  S5: ['伊兰龙', '超导缇塔', '领海至尊', '淤泥乌泽'],
  S6: ['风暴战犬', '失光迷鹭'],
}
function expectedPeriod(record) {
  if (family.has(record.title)) return 'permanent'
  if (record.eggGroups.some(Boolean)) return record.seasons[0]
  return Object.keys(bosses).find(season => bosses[season].includes(record.title)) || 'permanent'
}
const ids = rows => rows.map(row => row.id).sort()

function handbook(query, rare = ALL) {
  return filterRecords(index, { query, rare, eggGroup: ALL, attribute: ALL })
}

test('只有选中异色时显示获取赛季，选择子类后保留父项', () => {
  assert.deepEqual(rareChoices.map(o => o.value), [ALL, 'yes', 'no'])
  for (const pair of [true, false]) {
    for (const value of ['', 'no']) assert.equal(rareField(value, pair).subfilter, null)
    for (const { value } of periodChoices) {
      const field = rareField(value, pair)
      assert.equal(rareParent(value), 'yes')
      assert.equal(field.options[field.index].value, 'yes')
      assert.equal(field.subfilter.value, value)
    }
  }
})

test('异色选项与图鉴搜索、在线资料和随包资料一致', () => {
  const all = data.records.filter(record => record.rare)
  const found = new Set()
  for (const { value } of periodChoices.filter(option => option.value !== 'yes')) {
    const rows = all.filter(r => expectedPeriod(r) === value)
    const query = value === 'permanent' ? '常驻异色' : value + '异色'
    assert.deepEqual(ids(handbook('', value)), ids(rows))
    assert.deepEqual(ids(handbook(query)), ids(rows))
    for (const catalogue of [offline, online]) {
      assert.deepEqual(ids(filterCards({ rare: value }, catalogue)), ids(rows))
    }
    const match = createPetFilter('', value, { pair: true })
    const paired = candidates.filter(item => match(item, item.search))
    assert.deepEqual(ids(paired), ids(rows.filter(r => r.eggGroups.some(Boolean))).map(id => id + '-rare').sort())
    rows.forEach(r => found.add(r.id))
  }
  assert.deepEqual([...found].sort(), ids(all))
})

test('只追溯当前形态之前的进化节点，跳过旁支、后续形态和缺失条目', () => {
  const record = { id: 'boss', rare: true, eggGroups: [null, null], seasons: ['S6'],
    evolution: ['boss', 'future'], evolutionBranches: [['sibling', 'future']] }
  const lookup = new Map([['future', { eggGroups: ['动物组'], seasons: ['S3'] }],
    ['sibling', { eggGroups: ['动物组'], seasons: ['S2'] }]])
  assert.deepEqual(shinyPeriods(record, lookup), ['permanent'])
  record.evolutionBranches.push(['sibling', 'unknown', 'boss'])
  assert.deepEqual(shinyPeriods(record, lookup), ['S2'])
  assert.deepEqual(ids(handbook('S5异色 超导缇塔')), ['230-超导缇塔'])
  assert.equal(handbook('S6异色 超导缇塔').length, 0)
  assert.deepEqual(ids(handbook('S6 超导缇塔')), ['230-超导缇塔'])
})

test('保留图鉴赛季搜索，常驻家族不进入限定异色，支持编号和名称组合搜索', () => {
  assert.deepEqual(ids(handbook('s6')), ids(data.records.filter(r => r.seasons?.includes('S6'))))
  assert.deepEqual(ids(handbook('S6 047 异色')), ['047-护主犬'])
  assert.deepEqual(ids(handbook('呆呆铃', 'permanent')), ['494-呆呆铃'])
  assert.equal(handbook('呆呆铃', 'S5').length, 0)
  assert.equal(handbook('迪莫', 'permanent').length, 0)
  assert.equal(handbook('常驻异色', 'S6').length, 0)
})
