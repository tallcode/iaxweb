const SPECTRUM_BARS = 28

export function startSpectrum(element: HTMLElement, analyser: AnalyserNode): () => void {
  // The desktop card keeps its bars between playback sessions.
  if (!element.childElementCount) {
    for (let index = 0; index < SPECTRUM_BARS; index++) {
      const bar = document.createElement('span')
      bar.className = 'bar'
      element.append(bar)
    }
  }

  const frequencies = new Uint8Array(analyser.frequencyBinCount)
  const usableBins = Math.floor(frequencies.length * 0.85)
  const bars = Array.from(element.getElementsByTagName('span'), (bar, index) => {
    const start = Math.floor((index / SPECTRUM_BARS) * usableBins)
    const end = Math.max(start + 1, Math.floor(((index + 1) / SPECTRUM_BARS) * usableBins))
    return { bar, start, end }
  })

  let frame = requestAnimationFrame(render)
  function render(): void {
    analyser.getByteFrequencyData(frequencies)
    for (const { bar, start, end } of bars) {
      let sum = 0
      for (let bin = start; bin < end; bin++)
        sum += frequencies[bin] ?? 0
      bar.style.transform = `scaleY(${Math.max(0.02, sum / (end - start) / 255)})`
    }
    frame = requestAnimationFrame(render)
  }

  return () => {
    cancelAnimationFrame(frame)
    for (const { bar } of bars)
      bar.style.removeProperty('transform')
  }
}
