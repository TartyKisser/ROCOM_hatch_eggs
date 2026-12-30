const { uiImages, siteImage } = require('../../lib/site')
const { requestSite } = require('../../lib/tool-data')
const { uidValue, validUid, queryHome, harvestStats } = require('../../lib/garden')
const { parseMerchant } = require('./merchant')

const gardenUidKey = 'rocom_home_bound_uid'
const emptyGardenStats = harvestStats({}).map(stat => ({ ...stat, value: '—' }))
const wallpapers = ['wishes', 'wings', 'studio'].map(id => ({
  id, src: siteImage(`homepage/assets/s6-${id}.webp`),
}))

const tools = [
  { id: 'dex', group: 'dex', title: '精灵图鉴', note: '属性、种族值、蛋组与进化', route: '/pages/index/index' },
  { id: 'skill', group: 'dex', title: '技能图鉴', note: '技能效果、来源与适用精灵' },
  { id: 'egg', group: 'home', title: '孵蛋预测', note: '按蛋的身高和体重预测家族' },
  { id: 'pair', group: 'home', title: '精灵配对', note: '查看共同蛋组与可配对精灵' },
  { id: 'hatch', group: 'home', title: '家园小窝排布', note: '生成小窝位置和配对路径' },
  { id: 'garden', group: 'home', title: '家园查询', note: '按 UID 查询精灵、守卫和作物' },
  { id: 'adventure', group: 'explore', title: '异色抓取推荐', note: '按系别和星光值规划单刷混刷' },
  { id: 'map', group: 'explore', title: '世界地图', note: '查看图层、探索与采集点位' },
].map(tool => ({
  ...tool,
  url: tool.route || `/tools/${tool.id}/index`,
  image: `/pages/home/icons/${tool.id}.svg`,
}))

Page({
  data: {
    wallpapers, homeVisible: false, logo: uiImages.logo, coin: siteImage('web_images/coin.png'),
    merchantCover: siteImage('homepage/assets/roco-map-bg.webp'),
    tools,
    shop: [], hours: '', merchantNote: '正在获取当前商品…', loading: false,
    garden: { uid: '', nickname: '', draft: '', editing: false, loading: false, error: '', stats: emptyGardenStats },
  },

  onLoad() {
    this.gardenRequest = 0
    let uid = ''
    try { uid = uidValue(wx.getStorageSync(gardenUidKey)) } catch (_) { /* Storage is optional. */ }
    if (validUid(uid)) this.setData({ 'garden.uid': uid })
    this.refreshMerchant()
  },
  onShow() {
    this.setData({ homeVisible: true })
    this.refreshGarden()
  },
  onHide() { this.setData({ homeVisible: false }) },
  onUnload() { this.unloaded = true },
  onPullDownRefresh() {
    if (this.data.wallpapers.length < wallpapers.length) this.setData({ wallpapers })
    return Promise.all([this.refreshMerchant(), this.refreshGarden(true)]).finally(() => wx.stopPullDownRefresh())
  },

  onWallpaperError({ currentTarget: { dataset: { id } } }) {
    this.setData({ wallpapers: this.data.wallpapers.filter(slide => slide.id !== id) })
  },

  async refreshMerchant() {
    if (this.data.loading) return
    this.setData({ loading: true, merchantNote: '正在获取当前商品…' })
    try {
      const { items, hours } = parseMerchant(await requestSite('merchant_proxy.php', { dataType: 'text' }))
      if (this.unloaded) return
      this.setData({ shop: items, hours, merchantNote: items.length ? '' : hours ? '这个时段暂无在售商品。' : '每日 00:00–08:00 通常无远行商人。' })
    } catch (_) {
      if (!this.unloaded) this.setData({ merchantNote: '暂时无法获取商品，可点击刷新。' })
    } finally {
      if (!this.unloaded) this.setData({ loading: false })
    }
  },

  refreshGarden(refresh = false) {
    const { uid, editing } = this.data.garden
    if (uid && !editing) return this.loadGarden(uid, { refresh })
  },

  retryGarden() { return this.refreshGarden(true) },

  editGardenBinding() {
    this.gardenRequest += 1
    this.setData({ 'garden.draft': this.data.garden.uid, 'garden.editing': true, 'garden.loading': false, 'garden.error': '' })
  },

  cancelGardenBinding() {
    this.gardenRequest += 1
    this.setData({ 'garden.editing': false, 'garden.loading': false, 'garden.error': '' })
    this.refreshGarden()
  },

  inputGardenUid({ detail: { value } }) {
    this.setData({ 'garden.draft': uidValue(value), 'garden.error': '' })
  },

  bindGarden() {
    const uid = this.data.garden.draft
    if (!validUid(uid)) {
      this.setData({ 'garden.error': '请输入 5-10 位有效的游戏 ID。' })
      return
    }
    return this.loadGarden(uid, { binding: true })
  },

  unbindGarden() {
    try { wx.removeStorageSync(gardenUidKey) } catch (_) {
      this.setData({ 'garden.error': '解除绑定失败，请重试。' })
      return
    }
    this.gardenRequest += 1
    this.setData({ garden: { uid: '', nickname: '', draft: '', editing: false, loading: false, error: '', stats: emptyGardenStats } })
  },

  async loadGarden(uid, { binding = false, refresh = false } = {}) {
    if (this.data.garden.loading) return
    const request = ++this.gardenRequest
    const current = () => !this.unloaded && request === this.gardenRequest
    this.setData({ 'garden.loading': true, 'garden.error': '' })
    try {
      const snapshot = await queryHome(uid, refresh)
      if (!current()) return

      const stats = harvestStats(snapshot)
      const name = snapshot.home?.name
      const nickname = typeof name === 'string' ? name.trim() : ''
      if (binding) {
        try { wx.setStorageSync(gardenUidKey, uid) } catch (_) {
          throw new Error('保存游戏 ID 失败，请重试。')
        }
      }
      this.setData({ 'garden.uid': uid, 'garden.nickname': nickname, 'garden.stats': stats, 'garden.editing': false })
    } catch (error) {
      if (current()) this.setData({ 'garden.error': error.message || '家园查询失败，请重试。' })
    } finally {
      if (current()) this.setData({ 'garden.loading': false })
    }
  },

  onShopImageError({ currentTarget: { dataset: { index, id } } }) {
    if (this.data.shop[index]?.id === id) this.setData({ [`shop[${index}].icon`]: '' })
  },

  showProduct({ currentTarget: { dataset: { index } } }) {
    const item = this.data.shop[index]
    if (item?.description) wx.showModal({ title: item.name, content: item.description, showCancel: false })
  },

  openReminders({ currentTarget: { dataset: { tab } } }) {
    wx.navigateTo({ url: `/tools/merchant-reminders/index?tab=${tab}` })
  },

  openTool({ currentTarget: { dataset: { url } } }) {
    wx.navigateTo({ url, fail: () => wx.showToast({ title: '工具加载失败，请重试', icon: 'none' }) })
  },
})
