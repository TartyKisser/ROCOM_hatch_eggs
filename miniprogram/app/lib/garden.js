const { requestSite } = require('./tool-data')

const rows = value => Array.isArray(value) ? value : []
const uidValue = value => String(value || '').replace(/\D/g, '').slice(0, 10)
const validUid = value => /^\d{5,10}$/.test(value) && Number(value) > 0

function homeRequest(action, data) {
  return requestSite(`home_proxy.php?action=${action}`, {
    method: 'POST', data, header: { 'Content-Type': 'application/json' },
  })
}

async function queryHome(uid, refresh = false) {
  const snapshot = await homeRequest('query', { uid: Number(uid), refresh })
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || snapshot.detail) {
    throw new Error(snapshot?.detail || '家园数据格式有误')
  }
  return snapshot
}

function harvestStats(snapshot, now = Date.now()) {
  const pets = [...rows(snapshot.residents), ...rows(snapshot.guards)]
  return [
    { label: '可收取蛋', value: pets.filter(pet => pet?.hasEgg).length },
    { label: '可收集灵感', value: pets.filter(pet => pet?.feedStatus === '可收集').length },
    { label: '可收获植物', value: rows(snapshot.plants).filter(plant => plant?.ripeAt && Number(plant.ripeAt) * 1000 <= now).length },
  ]
}

module.exports = { rows, uidValue, validUid, homeRequest, queryHome, harvestStats }
