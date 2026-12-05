const { requestSite } = require('../../lib/tool-data')

const sessionKey = 'rocom-merchant-session'
const grantKey = 'rocom-merchant-grant'

function getStored(key) {
  try { return wx.getStorageSync(key) } catch (_) { return null }
}

function setStored(key, value) {
  try {
    if (value) wx.setStorageSync(key, value)
    else wx.removeStorageSync(key)
  } catch (_) { /* Storage can be unavailable on the device. */ }
}

let session = getStored(sessionKey)
let loginTask
let savedGrant = getStored(grantKey)

function request(action, payload = {}, token) {
  return requestSite('merchant_subscriptions.php', {
    method: 'POST', data: { action, ...payload }, header: token ? { 'X-ROCOM-Session': token } : {},
  })
}

function hasSession() {
  return Boolean(session?.token) && session.expiresAt > Math.floor(Date.now() / 1000) + 10
}

function login() {
  if (hasSession()) return Promise.resolve(session)
  if (!loginTask) {
    loginTask = new Promise((resolve, reject) => wx.login({
      success: ({ code }) => code ? resolve(code) : reject(new Error('微信登录失败，请重试')),
      fail: () => reject(new Error('微信登录失败，请重试')),
    })).then(code => request('login', { code })).then(result => {
      session = result
      setStored(sessionKey, session)
      return session
    }).finally(() => { loginTask = null })
  }
  return loginTask
}

async function authenticated(action, payload) {
  const current = await login()
  try {
    return await request(action, payload, current.token)
  } catch (error) {
    if (error.statusCode !== 401) throw error
    if (session === current) {
      session = null
      setStored(sessionKey, null)
    }
    return request(action, payload, (await login()).token)
  }
}

function rememberGrant(grant) {
  savedGrant = grant
  setStored(grantKey, grant)
}

module.exports = { catalog: () => request('catalog'), authenticated, hasSession, rememberGrant, getGrant: () => savedGrant }
