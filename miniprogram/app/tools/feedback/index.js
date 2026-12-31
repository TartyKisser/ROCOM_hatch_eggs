const { requestSite } = require('../../lib/tool-data')

const types = ['改进建议', '问题反馈', '想要功能']

Page({
  data: {
    types,
    type: types[0],
    message: '',
    canSend: false,
    sending: false,
    status: '',
    error: false,
  },

  selectType({ currentTarget: { dataset: { type } } }) {
    if (!this.data.sending) this.setData({ type, status: '' })
  },

  inputMessage({ detail: { value } }) {
    if (!this.data.sending) this.setData({ message: value, canSend: !!value.trim(), status: '' })
  },

  async submit() {
    const { type, message, sending } = this.data
    if (sending || !message.trim()) return
    this.setData({ sending: true, status: '' })
    try {
      const result = await requestSite('feedback.php', {
        method: 'POST',
        header: { 'content-type': 'application/json' },
        data: { source: 'miniprogram', type, message: message.trim() },
        timeout: 15000,
      })
      if (result?.ok !== true) throw new Error()
      this.setData({ message: '', canSend: false, status: '发送成功，感谢你的反馈！', error: false })
    } catch (error) {
      const status = error.statusCode === 429 ? '发送频繁，请稍后再试。' : '暂时无法发送，请稍后重试。'
      this.setData({ status, error: true })
    } finally {
      this.setData({ sending: false })
    }
  },
})
