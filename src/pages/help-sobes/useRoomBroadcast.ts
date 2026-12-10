import { computed, ref, shallowRef } from 'vue'

export type BroadcastPhase = 'idle' | 'starting' | 'live' | 'watching'
const localHostKey = 'help-sobes.broadcast-host'
type Signal =
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit }

export type BroadcastEvent =
  | {
      type: 'broadcast-state'
      self: string
      host: string | null
      iceServers: RTCIceServer[]
    }
  | { type: 'broadcast-watch'; peer: string; session: string }
  | ({ type: 'broadcast-signal'; peer: string; session: string } & Signal)
  | { type: 'broadcast-leave'; peer: string }

type Capture = {
  start(onEnded: (message: string) => void): Promise<MediaStream>
  switchScreen(): Promise<MediaStreamTrack | null>
  stop(): void
}

type Peer = {
  pc: RTCPeerConnection
  session: string
  candidates: RTCIceCandidateInit[]
  signaling: Promise<void>
}

export function useRoomBroadcast(
  send: (event: object) => void,
  media: Capture,
) {
  const phase = ref<BroadcastPhase>('idle')
  const switchingScreen = ref(false)
  const remoteStream = shallowRef<MediaStream | null>(null)
  const error = ref('')
  const peers = new Map<string, Peer>()
  let iceServers: RTCIceServer[] = []
  const self = ref('')
  let host: string | null = null
  let captureAttempt = 0
  let outbound: MediaStream | undefined
  let retry: number | undefined

  function closePeer(id: string) {
    const peer = peers.get(id)
    if (!peer) return
    peers.delete(id)
    peer.pc.close()
  }

  function clearConnections() {
    window.clearTimeout(retry)
    for (const id of peers.keys()) closePeer(id)
    remoteStream.value = null
  }

  function releaseCapture() {
    ++captureAttempt
    switchingScreen.value = false
    outbound = undefined
    media.stop()
  }

  function stop() {
    if (phase.value !== 'live' && phase.value !== 'starting') return
    if (outbound) send({ type: 'broadcast-stop' })
    releaseCapture()
    clearConnections()
    phase.value = 'idle'
  }

  async function start() {
    if (!self.value || phase.value !== 'idle') return
    error.value = ''
    if (!window.RTCPeerConnection) {
      error.value = 'Этот браузер не поддерживает трансляцию экрана.'
      return
    }

    const attempt = ++captureAttempt
    phase.value = 'starting'
    try {
      const stream = await media.start((message) => {
        if (attempt !== captureAttempt) return
        stop()
        error.value = message
      })
      if (attempt !== captureAttempt) return
      outbound = stream
      send({ type: 'broadcast-start' })
    } catch (cause) {
      if (attempt !== captureAttempt) return
      stop()
      error.value =
        cause instanceof Error ? cause.message : 'Не удалось начать трансляцию.'
    }
  }

  async function switchScreen() {
    if (phase.value !== 'live' || switchingScreen.value) return
    const attempt = captureAttempt
    switchingScreen.value = true
    error.value = ''
    try {
      const track = await media.switchScreen()
      if (!track || attempt !== captureAttempt) return
      // Late viewers get the updated outbound stream directly in offerTo().
      await Promise.all(
        Array.from(peers, async ([id, peer]) => {
          const sender = peer.pc
            .getSenders()
            .find((s) => s.track?.kind === 'video')
          if (!sender || sender.track === track) return
          try {
            await sender.replaceTrack(track)
          } catch {
            // Some encoders require renegotiation for a different capture source.
            if (attempt === captureAttempt && peers.get(id) === peer)
              await offerTo(id, peer.session)
          }
        }),
      )
    } catch (cause) {
      if (attempt === captureAttempt)
        error.value =
          cause instanceof Error ? cause.message : 'Не удалось сменить экран.'
    } finally {
      if (attempt === captureAttempt) switchingScreen.value = false
    }
  }

  function retryViewing(id: string, delay: number) {
    window.clearTimeout(retry)
    retry = window.setTimeout(() => {
      if (phase.value === 'watching' && host === id) watch(id)
    }, delay)
  }

  function openPeer(id: string, session: string): Peer {
    closePeer(id)
    const pc = new RTCPeerConnection({ iceServers })
    const peer: Peer = {
      pc,
      session,
      candidates: [],
      signaling: Promise.resolve(),
    }
    peers.set(id, peer)
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && peers.get(id) === peer)
        send({
          type: 'broadcast-signal',
          peer: id,
          session,
          candidate: candidate.toJSON(),
        })
    }
    pc.onconnectionstatechange = () => {
      if (peers.get(id) !== peer) return
      if (phase.value === 'watching') {
        if (pc.connectionState === 'connected') {
          window.clearTimeout(retry)
          error.value = ''
        } else if (
          pc.connectionState === 'disconnected' ||
          pc.connectionState === 'failed'
        ) {
          error.value = 'Восстанавливаем трансляцию…'
          retryViewing(id, pc.connectionState === 'failed' ? 500 : 4000)
        }
      } else if (pc.connectionState === 'failed') closePeer(id)
    }
    return peer
  }

  function watch(id: string) {
    remoteStream.value = null
    if (!window.RTCPeerConnection) {
      error.value = 'Этот браузер не поддерживает просмотр трансляции.'
      return
    }
    try {
      const session = crypto.randomUUID()
      const peer = openPeer(id, session)
      peer.pc.ontrack = ({ streams, track }) => {
        if (peers.get(id) !== peer) return
        // Playing our own mix in another tab feeds it back into system audio.
        // Even a video track event can carry a stream containing the audio track.
        if (localStorage.getItem(localHostKey) === id) {
          if (track.kind === 'video') remoteStream.value = new MediaStream([track])
          return
        }
        // Both tracks share a stream ID. Also accept streamless browser tracks.
        const stream = streams[0] ?? remoteStream.value ?? new MediaStream()
        if (!stream.getTrackById(track.id)) stream.addTrack(track)
        remoteStream.value = stream
      }
      send({ type: 'broadcast-watch', host: id, session })
      // Covers lost offers and networks where ICE stalls without reporting failure.
      retryViewing(id, 20000)
    } catch {
      error.value = 'Не удалось подключиться к трансляции. Пробуем снова…'
      retryViewing(id, 5000)
    }
  }

  async function offerTo(id: string, session: string) {
    if (!outbound || host !== self.value || phase.value !== 'live') return
    let peer: Peer | undefined
    try {
      peer = openPeer(id, session)
      for (const track of outbound.getTracks())
        peer.pc.addTransceiver(track, {
          direction: 'sendonly',
          streams: [outbound],
        })
      await peer.pc.setLocalDescription(await peer.pc.createOffer())
      if (peers.get(id) === peer)
        send({
          type: 'broadcast-signal',
          peer: id,
          session,
          description: peer.pc.localDescription!.toJSON(),
        })
    } catch {
      // The viewer retries negotiation; an error for one viewer leaves the others live.
      if (peers.get(id) === peer) closePeer(id)
    }
  }

  async function acceptSignal(id: string, peer: Peer, signal: Signal) {
    if (peers.get(id) !== peer) return
    const { pc } = peer
    if ('candidate' in signal) {
      if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate)
      else peer.candidates.push(signal.candidate)
      return
    }
    const receiving = host === id && phase.value === 'watching'
    if (signal.description.type !== (receiving ? 'offer' : 'answer')) return
    await pc.setRemoteDescription(signal.description)
    for (const candidate of peer.candidates) await pc.addIceCandidate(candidate)
    peer.candidates = []
    if (receiving) {
      await pc.setLocalDescription(await pc.createAnswer())
      if (peers.get(id) === peer)
        send({
          type: 'broadcast-signal',
          peer: id,
          session: peer.session,
          description: pc.localDescription!.toJSON(),
        })
    }
  }

  function handle(event: BroadcastEvent) {
    if (event.type === 'broadcast-state') {
      if (self.value && self.value !== event.self) disconnect()
      self.value = event.self
      iceServers = event.iceServers
      if (host === event.host) return
      host = event.host
      clearConnections()
      if (host === self.value) {
        if (outbound) {
          // Publish the confirmed host ID before making offers to any viewers.
          localStorage.setItem(localHostKey, self.value)
          phase.value = 'live'
        } else send({ type: 'broadcast-stop' })
      } else {
        // A previous stop acknowledgement can arrive while a new picker is open.
        if (!host && phase.value === 'starting') return
        if (phase.value === 'watching') error.value = ''
        if (phase.value === 'starting' || phase.value === 'live')
          releaseCapture()
        phase.value = host ? 'watching' : 'idle'
        if (host) {
          error.value = ''
          watch(host)
        }
      }
    } else if (event.type === 'broadcast-watch') {
      void offerTo(event.peer, event.session)
    } else if (event.type === 'broadcast-leave') {
      closePeer(event.peer)
    } else {
      const peer = peers.get(event.peer)
      if (!peer || peer.session !== event.session) return
      // WebSocket delivers frames in order; SDP and ICE setters themselves are async.
      peer.signaling = peer.signaling
        .then(() => acceptSignal(event.peer, peer, event))
        .catch(() => {
          if (peers.get(event.peer) !== peer) return
          closePeer(event.peer)
          if (phase.value === 'watching') retryViewing(event.peer, 1200)
        })
    }
  }

  function disconnect() {
    if (phase.value === 'live' || phase.value === 'starting') releaseCapture()
    clearConnections()
    self.value = ''
    host = null
    iceServers = []
    phase.value = 'idle'
    error.value = ''
  }

  return {
    ready: computed(() => !!self.value),
    phase,
    switchingScreen,
    remoteStream,
    error,
    start,
    switchScreen,
    stop,
    handle,
    disconnect,
  }
}
