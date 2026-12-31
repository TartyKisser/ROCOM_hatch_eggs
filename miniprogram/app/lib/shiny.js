// Shared by both clients. The bundled catalogue has numbers but no evolution trees.
const permanentNumbers = new Set([
  '340', '341',        // 火红尾、雅丹鬃
  '467', '468',        // 云梦豚、长江豚
  '494', '495', '496', // 呆呆铃、跳跳铃、铃兰夫人
])
const seasons = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']

function rareChoices({ pair = false, all = '' } = {}) {
  return [
    { value: all, label: '全部' },
    { value: 'yes', label: pair ? '异色' : '有异色' },
    { value: 'no', label: pair ? '普通' : '无异色' },
    { value: 'permanent', label: '常驻异色' },
    ...seasons.map(value => ({ value, label: value })),
  ]
}

function rareField({ pair = false } = {}) {
  // Four general choices on the first row, then S1–S6 together on the second.
  const options = rareChoices({ pair }).map(option => ({
    ...option, span: seasons.includes(option.value) ? 2 : 3,
  }))
  return { key: 'rare', label: '异色', index: 0, columns: 12, options }
}

function isEggGroup(group) {
  return group && group !== '不可繁殖' && String(group).toLowerCase() !== 'null'
}

function matchesRare(record, choice) {
  if (!choice || choice === 'all') return true
  if (choice === 'no') return !record.rare
  if (!record.rare) return false
  if (choice === 'yes') return true

  // A permanent shiny can still have a release season (e.g. 呆呆铃 in S5).
  const permanent = !record.eggGroups?.some(isEggGroup) || permanentNumbers.has(String(record.number))
  return permanent ? choice === 'permanent' : record.seasons?.includes(choice)
}

function createPetFilter(query, rare, { pair = false } = {}) {
  // Read the season before removing spaces so "S6 047" keeps the dex number.
  const input = String(query || '').toLowerCase()
  const season = input.match(/s\s*(\d+)/)
  let term = (season ? input.replace(season[0], '') : input).replace(/\s+/g, '')
  const shiny = term.includes('常驻') ? 'permanent'
    : term.includes('无异色') ? 'no' : term.includes('异色') ? 'yes' : ''
  term = term.replace('常驻', '').replace(/[有无]?异色/, '')

  // A bare S6 in the handbook still searches the full season. S6异色 and
  // season buttons always refer to shiny availability, as does S6 in pairing.
  const code = season && 'S' + season[1]
  const shinySeason = pair || shiny === 'yes' || shiny === 'permanent'
  return (record, search) => search.includes(term)
    && matchesRare(record, rare)
    && matchesRare(record, shiny)
    && (!code || (shinySeason ? matchesRare(record, code) : record.seasons?.includes(code)))
}

module.exports = { rareChoices, rareField, isEggGroup, createPetFilter }
