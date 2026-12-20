// Микрофон работает непрерывно, а каждая фраза уходит на распознавание отдельно.
class DictationProcessor extends AudioWorkletProcessor {
  constructor(options = {}) {
    super()
    this.frames = []
    this.length = 0
    this.voiced = 0
    this.voicedRun = 0
    this.longestRun = 0
    this.silence = 0
    this.detectPauses = options.processorOptions?.detectPauses
    // В отличие от silence, этот счётчик сохраняется между фрагментами распознавания.
    this.quietSamples = null
    this.active = true
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') {
        this.active = false
        this.flush()
        this.port.postMessage('stopped')
      }
    }
  }

  process(inputs) {
    if (!this.active) return false
    const input = inputs[0][0]
    if (!input?.length) return true
    let energy = 0
    for (const value of input) energy += value * value
    const audible = energy / input.length > 0.0025 ** 2

    this.frames.push(input.slice())
    this.length += input.length
    if (audible) {
      this.voiced += input.length
      this.voicedRun += input.length
      this.longestRun = Math.max(this.longestRun, this.voicedRun)
      this.silence = 0
    } else if (this.voiced) {
      this.voicedRun = 0
      this.silence += input.length
    } else {
      // Оставляем запас перед началом тихих согласных, не накапливая долгую тишину.
      while (this.length > sampleRate * 0.35 && this.frames.length > 1)
        this.length -= this.frames.shift().length
    }

    if (
      this.silence >= sampleRate * 0.65 ||
      (this.length >= sampleRate * 6 && this.silence >= sampleRate * 0.28) ||
      (this.length >= sampleRate * 10 && this.silence >= sampleRate * 0.18)
    ) {
      this.flush(false)
    } else if (this.length >= sampleRate * 14) {
      this.flush(this.silence < sampleRate * 0.15)
    }

    if (this.detectPauses) {
      if (audible) {
        if (this.quietSamples === null) this.port.postMessage('speech')
        this.quietSamples = 0
      } else if (this.quietSamples !== null) {
        this.quietSamples += input.length
        if (this.quietSamples >= sampleRate * 1.6) {
          this.quietSamples = null
          this.port.postMessage('pause')
        }
      }
    }
    return true
  }

  flush(keepTail = false) {
    // У отдельных щелчков клавиатуры нет протяжённого звука, как у короткого слова.
    const tail = []
    let tailLength = 0
    if (
      this.voiced >= sampleRate * 0.12 &&
      this.longestRun >= sampleRate * 0.05
    ) {
      const phrase = new Float32Array(this.length)
      let offset = 0
      for (const frame of this.frames) {
        phrase.set(frame, offset)
        offset += frame.length
      }
      if (keepTail) {
        for (
          let i = this.frames.length - 1;
          i >= 0 && tailLength < sampleRate * 0.25;
          i--
        ) {
          tail.unshift(this.frames[i])
          tailLength += this.frames[i].length
        }
      }
      this.port.postMessage(phrase, [phrase.buffer])
    }
    this.frames = tail
    this.length = tailLength
    this.voiced = this.silence = 0
    this.voicedRun = this.longestRun = 0
  }
}

registerProcessor('sobes-dictation', DictationProcessor)
