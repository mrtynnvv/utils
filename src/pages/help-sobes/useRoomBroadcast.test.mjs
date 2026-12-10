import assert from 'node:assert/strict'
import test from 'node:test'

import { useRoomBroadcast } from './useRoomBroadcast.ts'

test('a sibling tab plays only the screen until the host moves to another browser', async (t) => {
  let peer
  class Peer {
    constructor() { peer = this }
    close() {}
  }
  class Stream {
    constructor(tracks) { this.tracks = tracks }
    getTrackById(id) { return this.tracks.find((track) => track.id === id) }
  }
  const saved = new Map()
  const globals = {
    window: { RTCPeerConnection: Peer, clearTimeout() {}, setTimeout() {} },
    RTCPeerConnection: Peer,
    MediaStream: Stream,
    localStorage: { getItem: (key) => saved.get(key), setItem: (key, value) => saved.set(key, value) },
  }
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }

  const video = { kind: 'video', id: 'screen' }
  const audio = { kind: 'audio', id: 'mix' }
  const outgoing = new Stream([video, audio])
  const media = { start: async () => outgoing, stop() {} }
  const send = () => {}
  const host = useRoomBroadcast(send, media)
  const sibling = useRoomBroadcast(send, media)
  const state = (self, host) => ({ type: 'broadcast-state', self, host, iceServers: [] })
  host.handle(state('presenter', null))
  await host.start()
  assert.equal(saved.size, 0)
  host.handle(state('presenter', 'presenter'))
  assert.equal(host.phase.value, 'live')

  sibling.handle(state('sibling', 'presenter'))
  // The video event already carries the complete stream before the audio event arrives.
  peer.ontrack({ streams: [outgoing], track: video })
  assert.deepEqual(sibling.remoteStream.value.tracks, [video])
  peer.ontrack({ streams: [outgoing], track: audio })
  assert.deepEqual(sibling.remoteStream.value.tracks, [video])

  sibling.handle(state('sibling', 'remote-presenter'))
  peer.ontrack({ streams: [outgoing], track: audio })
  peer.ontrack({ streams: [outgoing], track: video })
  assert.equal(sibling.remoteStream.value, outgoing)
  assert.deepEqual(outgoing.tracks, [video, audio])
})
