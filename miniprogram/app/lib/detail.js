const { getCard, getCatalogue, decodeId } = require('./catalog')
const { siteImage, uiImages } = require('./site')
const { syncHandbook } = require('./sync')

const statNames = ['生命', '物攻', '魔攻', '物防', '魔防', '速度']
const tabs = [{ value: 'overview', label: '资料' }, { value: 'skills', label: '技能' }, { value: 'research', label: '图鉴课题' }]

function valueOr(value, fallback = '暂无') {
  return value === null || value === undefined || value === '' ? fallback : value
}

function range(min, max, unit) {
  const values = [min, max].filter(value => valueOr(value, '') !== '')
  return values.length ? `${values.join(' - ')} ${unit}` : '暂无'
}

function items(value) {
  return Array.isArray(value) ? value.filter(Boolean) : []
}

function getSkillCards(records, bundle, version) {
  const definitions = bundle?.definitions
  return items(records).filter(entry => bundle || entry.name).map((entry, index) => {
    const skill = definitions ? { ...definitions[entry[0]], level: entry[1], source: entry[2], unlock: entry[3] } : entry
    const { source, level, unlock } = skill
    const icon = skill.icon || (bundle ? '' : `skills/${skill.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.png`)
    return {
      key: index,
      name: skill.name,
      icon: siteImage(icon, version),
      source,
      level,
      unlock,
      description: valueOr(skill.description, '暂无描述。'),
      meta: [source, skill.cost && `耗能 ${skill.cost}`, skill.category,
        skill.type && `${skill.type}系`, skill.power && skill.power !== '0' && `威力 ${skill.power}`].filter(Boolean).join(' · '),
    }
  })
}

function createDetailPage(bundle) {
  return {
    data: {
      record: null,
      rareIcon: uiImages.rare,
      noRareIcon: uiImages.noRare,
      loading: false,
      tabs,
      tab: 'overview',
      itemKind: 'egg',
      itemImage: '',
      itemLabel: '精灵蛋',
      shiny: false,
      shinyEgg: false,
      portrait: '',
      skillSource: 'all',
      skillChoices: [],
      skills: [],
    },

    onLoad(options) {
      const id = decodeId(options.id)
      if (bundle) {
        const catalogue = getCatalogue(false)
        if (!this.showRecord(id, bundle.records[id], catalogue)) {
          const route = getCard(id, catalogue)?.route
          if (route && !route.startsWith(bundle.root)) wx.redirectTo({ url: route })
        }
      } else {
        this.openOnlineRecord(id)
      }
    },

    onUnload() {
      this.unloaded = true
    },

    async openOnlineRecord(id) {
      if (!getCatalogue().online) {
        this.setData({ loading: true })
        await syncHandbook()
        if (this.unloaded) return
      }
      const catalogue = getCatalogue()
      if (this.showRecord(id, catalogue.details?.get(id), catalogue)) return
      const local = !catalogue.online && getCard(id, getCatalogue(false))
      if (local) {
        wx.redirectTo({ url: local.route, fail: () => this.setData({ loading: false }) })
        return
      }
      this.setData({ loading: false })
    },

    showRecord(id, detail, catalogue) {
      const card = getCard(id, catalogue)
      if (!card || !detail) return false
      this.catalogue = catalogue
      this.detail = detail
      const { stats, eggSize, research } = detail
      const hasEgg = detail.hasEgg !== false
      const itemKind = hasEgg ? 'egg' : 'fruit'
      const images = bundle ? detail.images : {
        portrait: detail.portrait,
        shiny: detail.rare ? detail.rarePath : '',
        egg: detail['icon-egg'],
        fruit: detail['icon-fruit'],
        shinyEgg: detail['icon-egg-rare'],
      }
      const imagePaths = Object.fromEntries(Object.entries(images).map(([key, file]) => [key, siteImage(file, catalogue.version)]))
      const branches = items(detail.evolutionBranches)
      this.evolutionBranches = (branches.length ? branches : [detail.evolution])
        .map(ids => items(ids).map(stage => getCard(stage, catalogue)).filter(Boolean))
        .filter(chain => chain.length)
      const branchLabels = this.evolutionBranches.length > 1
        ? this.evolutionBranches.map(chain => chain[chain.length - 1].title.replace(/^.+（(.+)）$/, '$1'))
        : []
      const record = {
        ...card,
        seasonLabel: card.seasons.join(' / '),
        images: imagePaths,
        hasEgg,
        groups: card.eggGroups.join(' / ') || '不可繁殖',
        gender: valueOr(detail.genderRatio),
        description: valueOr(detail.description, '暂无简介。'),
        stats: statNames.map(name => ({
          name,
          value: valueOr(stats && stats[name]),
          width: Math.min(100, Math.max(0, Number(stats && stats[name]) || 0) / 180 * 100),
        })),
        measurements: [
          { label: '种族值', value: valueOr(stats && stats.种族值) },
          { label: '身高', value: valueOr(detail.height) },
          { label: '体重', value: valueOr(detail.weight) },
        ],
        starlight: valueOr(detail.baseStarlightValue),
        rockCoin: valueOr(detail.baseReviewRockCoin),
        distribution: valueOr(detail.distribution, '暂无分布资料。'),
        eggMeasures: hasEgg && eggSize ? [
          { label: '蛋身高', value: range(eggSize.heightMin, eggSize.heightMax, 'm') },
          { label: '蛋体重', value: range(eggSize.weightMin, eggSize.weightMax, 'kg') },
        ] : [],
        branchLabels,
        evolution: this.evolutionBranches[0] || [],
        abilities: items(detail.abilities).map((ability, key) => ({
          key, name: valueOr(ability.name), description: valueOr(ability.description, '暂无描述。'),
        })),
        progress: research && research.progress ? research.progress : '',
        tasks: items(research?.tasks).map((task, key) => ({ key, name: valueOr(task.name, '-') })),
      }
      this.setData({
        record,
        branchIndex: 0,
        loading: false,
        portrait: imagePaths.portrait || card.thumb,
        itemKind,
        itemLabel: hasEgg ? '精灵蛋' : '精灵果实',
        itemImage: imagePaths[itemKind],
      })
      wx.setNavigationBarTitle({ title: card.title })
      return true
    },

    selectBranch(event) {
      const branchIndex = Number(event.currentTarget.dataset.index)
      const evolution = this.evolutionBranches[branchIndex]
      if (evolution) this.setData({ branchIndex, 'record.evolution': evolution })
    },

    openEvolution(event) {
      const stage = getCard(event.currentTarget.dataset.id, this.catalogue)
      if (!stage || stage.id === this.data.record.id) return
      wx.redirectTo({
        url: stage.route,
        fail: () => wx.showToast({ title: '详情加载失败，请重试', icon: 'none' }),
      })
    },

    toggleShiny() {
      const { images, thumb } = this.data.record
      if (!images.shiny) return
      const shiny = !this.data.shiny
      this.setData({ shiny, portrait: shiny ? images.shiny : images.portrait || thumb })
    },

    onPortraitError(event) {
      const { src } = event.currentTarget.dataset
      if (src !== this.data.portrait) return
      const fallback = this.data.shiny ? '' : this.data.record.thumb
      this.setData({ portrait: src === fallback ? '' : fallback })
    },

    selectItem(event) {
      this.updateItem(event.currentTarget.dataset.kind, this.data.shinyEgg)
    },

    selectEgg(event) {
      this.updateItem('egg', event.currentTarget.dataset.shiny === 'yes')
    },

    updateItem(kind, shinyEgg) {
      const { hasEgg, images } = this.data.record
      const isFruit = kind === 'fruit'
      if (!isFruit && !hasEgg) return
      const appearance = shinyEgg && Boolean(images.shinyEgg)
      this.setData({
        itemKind: kind,
        shinyEgg: appearance,
        itemImage: isFruit ? images.fruit : appearance ? images.shinyEgg : images.egg,
        itemLabel: isFruit ? '精灵果实' : appearance ? '异色蛋' : '精灵蛋',
      })
    },

    onItemImageError(event) {
      if (event.currentTarget.dataset.src === this.data.itemImage) this.setData({ itemImage: '' })
    },

    selectTab(event) {
      const tab = event.currentTarget.dataset.tab
      if (tab === this.data.tab) return
      const patch = { tab }
      if (tab === 'skills' && !this.skillCards) {
        this.skillCards = getSkillCards(this.detail.skills, bundle, this.catalogue.version)
        const sources = [...new Set(this.skillCards.map(skill => skill.source).filter(Boolean))]
        patch.skillChoices = [{ value: 'all', label: '全部' }, ...sources.map(source => ({ value: source, label: source }))]
        patch.skills = this.skillCards
      }
      this.setData(patch, () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
    },

    selectSkillSource(event) {
      const skillSource = event.currentTarget.dataset.source
      const skills = skillSource === 'all' ? this.skillCards : this.skillCards.filter(skill => skill.source === skillSource)
      this.setData({ skillSource, skills })
    },

    onSkillImageError(event) {
      const { key } = event.currentTarget.dataset
      const skill = this.skillCards[key]
      if (skill) skill.icon = ''
      const index = this.data.skills.findIndex(item => item.key === Number(key))
      if (index >= 0) this.setData({ [`skills[${index}].icon`]: '' })
    },
  }
}

module.exports = { createDetailPage }
