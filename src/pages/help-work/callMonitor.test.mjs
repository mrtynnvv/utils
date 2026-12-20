import assert from 'node:assert/strict'
import test from 'node:test'

import { createCallMonitor } from './callMonitor.ts'

test('flushes colleagues and mic turns separately on pause and coalesces queued chunks of same speaker', async () => {
  const firstCall = Promise.withResolvers()
  const delivered = []
  const previews = []

  const monitor = createCallMonitor({
    async sendTurn(speaker, text) {
      delivered.push([speaker, text])
      if (delivered.length === 1) await firstCall.promise
    },
    onPreview(preview) {
      if (preview) previews.push([preview.speaker, preview.text])
    },
  })

  monitor.append('colleagues', 'У нас три сервиса на NestJS.')
  monitor.onPause('colleagues')

  // While first request is in flight, two more colleague phrases arrive and pause, followed by mic
  monitor.append('colleagues', 'Очереди работают через RabbitMQ.')
  monitor.onPause('colleagues')
  monitor.append('colleagues', 'А база данных — PostgreSQL.')
  monitor.onPause('colleagues')
  monitor.append('me', 'Да, с этим стеком работал.')
  monitor.onPause('me')

  firstCall.resolve()
  await monitor.flushNow()

  assert.deepEqual(delivered, [
    ['colleagues', 'У нас три сервиса на NestJS.'],
    ['colleagues', 'Очереди работают через RabbitMQ. А база данных — PostgreSQL.'],
    ['me', 'Да, с этим стеком работал.'],
  ])
  assert.equal(previews[0][0], 'colleagues')
})

test('flushes long continuous monologue without waiting for 1.6s pause', async () => {
  const delivered = []
  const monitor = createCallMonitor({
    async sendTurn(speaker, text) {
      delivered.push([speaker, text])
    },
  })

  const chunk =
    'Сейчас подробно расскажу про архитектуру нашего биллинга, миграции схемы и взаимодействие фронта с API шлюзом.'
  monitor.append('colleagues', chunk)
  monitor.append('colleagues', chunk)
  monitor.append('colleagues', chunk)
  await monitor.flushNow()

  assert.equal(delivered.length, 1)
  assert.equal(delivered[0][0], 'colleagues')
  assert.ok(delivered[0][1].length >= 240)
})

test('keeps listening after transient network failure on a single turn', async () => {
  const errors = []
  const delivered = []
  let attempt = 0

  const monitor = createCallMonitor({
    async sendTurn(speaker, text) {
      attempt++
      if (attempt === 1) throw new Error('Временный сбой сети')
      delivered.push([speaker, text])
    },
    onError(error) {
      errors.push(error.message)
    },
  })

  monitor.append('colleagues', 'Первая реплика.')
  monitor.onPause('colleagues')
  await monitor.flushNow()

  monitor.append('me', 'Вторая реплика проходит штатно.')
  monitor.onPause('me')
  await monitor.flushNow()

  assert.deepEqual(errors, ['Временный сбой сети'])
  assert.deepEqual(delivered, [['me', 'Вторая реплика проходит штатно.']])
})
