// These families stay permanent even though they can breed.
const permanentNumbers = new Set([
  '340', '341',        // 火红尾、雅丹鬃
  '467', '468',        // 云梦豚、长江豚
  '494', '495', '496', // 呆呆铃、跳跳铃、铃兰夫人
])
const seasons = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']
const periodChoices = [
  { value: 'yes', label: '不限' },
  { value: 'permanent', label: '常驻异色' },
  ...seasons.map(value => ({ value, label: value })),
]

// Keep one selection so switching away from 有异色 also clears its subfilter.
function rareParent(value) {
  return periodChoices.some(option => option.value === value) ? 'yes' : value
}

function rareChoices({ pair = false, all = '' } = {}) {
  return [
    { value: all, label: '全部' },
    { value: 'yes', label: pair ? '异色' : '有异色' },
    { value: 'no', label: pair ? '普通' : '无异色' },
  ]
}

function rareField(value = '', pair = false) {
  const options = rareChoices({ pair })
  const parent = rareParent(value)
  return {
    key: 'rare', label: pair ? '外观' : '异色', value, columns: 3, options,
    index: options.findIndex(option => option.value === parent),
    subfilter: parent === 'yes' ? {
      label: '获取赛季', value, columns: 4, options: periodChoices,
      index: periodChoices.findIndex(option => option.value === value),
    } : null,
  }
}

function isEggGroup(group) {
  return group && group !== '不可繁殖' && String(group).toLowerCase() !== 'null'
}

function shinyPeriods(record, byId) {
  if (!record.rare) return []
  if (permanentNumbers.has(String(record.number))) return ['permanent']
  if (record.eggGroups?.some(isEggGroup)) return record.seasons || []

  // Check only ancestors on paths containing this exact form. Neither a sibling
  // nor a later evolution can make an otherwise permanent shiny seasonal.
  const seasons = new Set()
  let hasBreeder = false
  const paths = [record.evolution, ...(record.evolutionBranches || [])]
  for (const path of paths) {
    if (!Array.isArray(path)) continue
    const end = path.indexOf(record.id)
    for (let i = 0; i < end; i++) {
      const ancestor = byId.get(path[i])
      if (!ancestor?.eggGroups?.some(isEggGroup)) continue
      if (permanentNumbers.has(String(ancestor.number))) return ['permanent']
      hasBreeder = true
      for (const season of ancestor.seasons || []) seasons.add(season)
    }
  }
  if (!hasBreeder) return ['permanent']
  return seasons.size ? [...seasons] : record.seasons || []
}

function matchesRare(record, choice, periods) {
  if (!choice || choice === 'all') return true
  if (choice === 'no') return !record.rare
  if (!record.rare) return false
  if (choice === 'yes') return true

  // Pairing only supplies breedable forms and needs no evolution lookup.
  return (periods || shinyPeriods(record)).includes(choice)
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
  return (record, search, periods) => search.includes(term)
    && matchesRare(record, rare, periods)
    && matchesRare(record, shiny, periods)
    && (!code || (shinySeason ? matchesRare(record, code, periods) : record.seasons?.includes(code)))
}

module.exports = { rareChoices, rareParent, periodChoices, rareField, isEggGroup, shinyPeriods, createPetFilter }
