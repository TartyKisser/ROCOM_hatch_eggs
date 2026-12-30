const { typeOptions, filterCards, getCard, getCatalogue } = require('../../lib/catalog')
const { syncHandbook } = require('../../lib/sync')
const { uiImages } = require('../../lib/site')

const PAGE_SIZE = 24
const BACK_TO_TOP_OFFSET = 320
const emptyFilters = { query: '', attribute: '', eggGroup: '', rare: '' }
const filterLabels = { attribute: '系别', eggGroup: '蛋组', rare: '异色' }
const allChoice = { label: '全部', value: '' }
const typeChoices = [allChoice, ...typeOptions.map(type => ({ ...type, value: type.label }))]
const rareChoices = [allChoice, { label: '有异色', value: 'yes' }, { label: '无异色', value: 'no' }]

Page({
  data: {
    filters: emptyFilters,
    order: 'asc',
    orderOptions: [{ value: 'asc', label: '正序' }, { value: 'desc', label: '倒序' }],
    wallpaper: uiImages.wallpaper,
    logo: uiImages.logo,
    rareIcon: uiImages.rare,
    filterControls: [],
    cards: [],
    count: 0,
    matching: 0,
    showBackToTop: false,
    isFiltered: false,
    syncNote: '',
  },

  onLoad() {
    this.catalogue = getCatalogue()
    this.failedThumbnails = new Set()
    this.updateFilters(emptyFilters)
  },

  onShow() {
    this.refreshCatalogue()
  },

  onUnload() {
    this.unloaded = true
  },

  onPullDownRefresh() {
    this.refreshCatalogue(true).finally(() => wx.stopPullDownRefresh())
  },

  async refreshCatalogue(force = false) {
    const reachable = await syncHandbook(force)
    if (this.unloaded) return
    const catalogue = getCatalogue()
    if (catalogue !== this.catalogue || (reachable && (force || this.data.syncNote))) {
      this.catalogue = catalogue
      this.failedThumbnails.clear()
      this.updateFilters(this.data.filters, { limit: Math.max(PAGE_SIZE, this.data.cards.length) })
    }
    this.setData({ syncNote: reachable ? '' : catalogue.online ? '正在显示最近同步的资料' : '正在显示随版本提供的资料' })
  },

  withThumbnail(card) {
    return this.failedThumbnails.has(card.id) ? { ...card, thumb: '' } : card
  },

  updateFilters(filters, { order = this.data.order, limit = PAGE_SIZE } = {}) {
    const { eggGroups, index } = this.catalogue
    if (filters.eggGroup && !eggGroups.includes(filters.eggGroup)) filters = { ...filters, eggGroup: '' }
    const direction = order === 'desc' ? -1 : 1
    this.matchingCards = filterCards(filters, this.catalogue)
      .sort((a, b) => direction * (Number(a.number) - Number(b.number)))
    const cards = this.matchingCards.slice(0, limit).map(card => this.withThumbnail(card))
    const filterChoices = {
      attribute: typeChoices,
      eggGroup: [allChoice, ...eggGroups.map(label => ({ label, value: label }))],
      rare: rareChoices,
    }
    this.setData({
      filters,
      order,
      cards,
      count: index.length,
      filterControls: Object.entries(filterLabels).map(([key, label]) => {
        const options = filterChoices[key]
        return { key, label, options, index: Math.max(0, options.findIndex(option => option.value === filters[key])) }
      }),
      matching: this.matchingCards.length,
      isFiltered: Object.values(filters).some(Boolean),
    })
  },

  onSearch(event) {
    this.updateFilters({ ...this.data.filters, query: event.detail.value })
  },

  selectFilter({ detail: { key, value } }) {
    this.updateFilters({ ...this.data.filters, [key]: value })
  },

  changeOrder({ currentTarget: { dataset: { order } } }) {
    if (order !== this.data.order) this.updateFilters(this.data.filters, { order })
  },

  clearFilters() {
    this.selectComponent('#dex-filters')?.close()
    this.updateFilters(emptyFilters)
  },

  onPageScroll({ scrollTop }) {
    const showBackToTop = scrollTop >= BACK_TO_TOP_OFFSET
    if (showBackToTop !== this.data.showBackToTop) this.setData({ showBackToTop })
  },

  backToTop() {
    wx.pageScrollTo({ scrollTop: 0, duration: 240 })
  },

  onReachBottom() {
    const start = this.data.cards.length
    if (start >= this.matchingCards.length) return
    const next = this.matchingCards.slice(start, start + PAGE_SIZE)
    const patch = {}
    next.forEach((card, index) => { patch[`cards[${start + index}]`] = this.withThumbnail(card) })
    this.setData(patch)
  },

  onThumbError(event) {
    const { index, id, src } = event.currentTarget.dataset
    const card = this.data.cards[index]
    if (!card || card.id !== id || card.thumb !== src) return
    this.failedThumbnails.add(id)
    this.setData({ [`cards[${index}].thumb`]: '' })
  },

  openRecord(event) {
    const card = getCard(event.currentTarget.dataset.id, this.catalogue)
    if (card) wx.navigateTo({
      url: card.route,
      fail: () => wx.showToast({ title: '详情加载失败，请重试', icon: 'none' }),
    })
  },
})
