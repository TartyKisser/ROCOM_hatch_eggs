const { siteImage } = require('../../lib/site')
const api = require('./api')

const accepted = new Set(['accept', 'acceptWithAudio', 'acceptWithAlert'])
const stateLabels = {
  pending: '等待下次上架',
  sending: '正在发送',
  reauthorize: '授权失效，请取消后重新订阅',
  uncertain: '发送结果待确认，可取消后重新订阅',
}

Page({
  data: {
    tab: 'choose', items: [], subscriptions: [], query: '', count: 0, selectedCount: 0,
    templateId: '', next: null, remaining: 0, grant: null, loading: false, busy: false, error: '', notice: '',
  },

  onLoad({ tab } = {}) {
    this.products = []
    this.selection = new Set()
    this.drafts = []
    this.setData({ tab: tab === 'mine' ? 'mine' : 'choose', grant: api.getGrant() || null })
    this.refresh()
  },

  onShow() {
    if (this.data.templateId && this.data.tab === 'mine') this.refresh()
  },

  onUnload() { this.unloaded = true },
  onPullDownRefresh() { this.refresh().finally(() => wx.stopPullDownRefresh()) },

  async refresh() {
    if (this.data.loading || this.data.busy) return
    this.setData({ loading: true, error: '' })
    try {
      const { templateId, products } = await api.catalog()
      if (this.unloaded) return
      this.products = products.map(product => ({ ...product, image: siteImage(product.icon) }))
      this.setData({ templateId, count: this.products.length })
      this.updateCatalogue()
      if (this.data.tab === 'mine' || api.hasSession()) {
        const { subscriptions } = await api.authenticated('list')
        if (!this.unloaded) this.setSubscriptions(subscriptions)
      }
    } catch (error) {
      if (!this.unloaded) this.setData({ error: error.message })
    } finally {
      if (!this.unloaded) this.setData({ loading: false })
    }
  },

  setSubscriptions(subscriptions) {
    const rows = subscriptions.map(row => ({
      ...row, name: row.product.name, image: siteImage(row.product.icon), status: stateLabels[row.state],
    }))
    for (const row of rows) this.selection.delete(row.product.id)
    this.setData({ subscriptions: rows })
    this.updateCatalogue()
  },

  updateCatalogue() {
    const term = this.data.query.trim()
    const subscribed = new Set(this.data.subscriptions.map(row => row.product.id))
    this.setData({
      items: this.products.filter(product => product.name.includes(term)).map(product => ({
        ...product, selected: this.selection.has(product.id), subscribed: subscribed.has(product.id),
      })),
      selectedCount: this.selection.size,
    })
  },

  changeTab({ currentTarget: { dataset: { tab } } }) {
    if (this.data.busy || this.data.loading || this.data.next || tab === this.data.tab) return
    this.setData({ tab, error: '', notice: '' })
    if (tab === 'mine') this.refresh()
  },

  search({ detail: { value } }) {
    this.setData({ query: value })
    this.updateCatalogue()
  },

  toggle({ currentTarget: { dataset: { id } } }) {
    if (this.data.loading || this.data.busy || this.data.next || this.data.grant) return
    if (this.data.subscriptions.some(row => row.product.id === id)) return
    if (!this.selection.delete(id)) this.selection.add(id)
    this.updateCatalogue()
  },

  updateDrafts() {
    this.setData({ next: this.drafts[0] || null, remaining: this.drafts.length })
  },

  async prepare() {
    if (!this.selection.size || !this.data.templateId || this.data.busy || this.data.loading || this.data.grant) return
    this.setData({ busy: true, error: '', notice: '' })
    try {
      const { drafts, subscriptions } = await api.authenticated('prepare', { products: [...this.selection] })
      if (this.unloaded) return
      this.drafts = drafts.map(draft => ({
        ...draft, product: { ...draft.product, image: siteImage(draft.product.icon) },
      }))
      this.setSubscriptions(subscriptions)
      this.updateDrafts()
      if (drafts.length) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
      else this.setData({ notice: '所选商品已在我的订阅中' })
    } catch (error) {
      if (!this.unloaded) this.setData({ error: error.message })
    } finally {
      if (!this.unloaded) this.setData({ busy: false })
    }
  },

  reselect() {
    if (this.data.busy || this.data.grant) return
    this.drafts = []
    this.updateDrafts()
  },

  authorizeNext() {
    const next = this.drafts[0]
    const { templateId, busy, loading, grant } = this.data
    if (!next || busy || loading || grant) return
    this.setData({ busy: true, error: '', notice: '' })
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: result => {
        if (accepted.has(result[templateId])) {
          const acceptedGrant = { ticket: next.ticket, name: next.product.name, productId: next.product.id }
          api.rememberGrant(acceptedGrant)
          if (!this.unloaded) this.setData({ grant: acceptedGrant })
          this.saveGrant(acceptedGrant)
        } else if (!this.unloaded) {
          this.drafts.shift()
          this.selection.delete(next.product.id)
          this.updateDrafts()
          this.updateCatalogue()
          this.setData({ busy: false, notice: `${next.product.name}未授权` })
        }
      },
      fail: () => {
        if (!this.unloaded) this.setData({ busy: false, error: '微信订阅窗口打开失败，请重试' })
      },
    })
  },

  retryGrant() {
    if (this.data.grant && !this.data.busy && !this.data.loading) return this.saveGrant(this.data.grant)
  },

  async saveGrant(grant) {
    if (!this.unloaded) this.setData({ busy: true, error: '' })
    try {
      const { subscriptions, state } = await api.authenticated('activate', { ticket: grant.ticket })
      api.rememberGrant(null)
      if (this.unloaded) return
      this.drafts = this.drafts.filter(draft => draft.ticket !== grant.ticket)
      this.selection.delete(grant.productId)
      this.setSubscriptions(subscriptions)
      this.updateDrafts()
      const notice = state === 'sent' ? `${grant.name}的上架提醒已发送` : `已订阅${grant.name}的下次上架提醒`
      this.setData({ grant: null, notice, tab: this.drafts.length ? 'choose' : 'mine' })
    } catch (error) {
      if (error.statusCode === 409) {
        api.rememberGrant(null)
        if (!this.unloaded) {
          this.drafts = this.drafts.filter(draft => draft.ticket !== grant.ticket)
          this.updateDrafts()
          this.setData({ grant: null })
        }
      }
      if (!this.unloaded) this.setData({ error: error.message })
    } finally {
      if (!this.unloaded) this.setData({ busy: false })
    }
  },

  async cancel({ currentTarget: { dataset: { id } } }) {
    if (this.data.busy || this.data.loading) return
    this.setData({ busy: true, error: '', notice: '' })
    try {
      const { subscriptions } = await api.authenticated('cancel', { ticket: id })
      if (!this.unloaded) {
        this.setSubscriptions(subscriptions)
        this.setData({ notice: '已取消订阅' })
      }
    } catch (error) {
      if (!this.unloaded) this.setData({ error: error.message })
    } finally {
      if (!this.unloaded) this.setData({ busy: false })
    }
  },
})
