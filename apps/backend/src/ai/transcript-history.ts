export interface TranscriptTurn {
  id: string
  text: string
  transmissionId?: string | undefined
  partIndex?: number | undefined
}

const MAX_TURNS = 500
// DashScope context enhancement truncates silently beyond 400 chars per turn.
const ASR_CONTEXT_BUDGET = 380
const LLM_HISTORY_BUDGET = 2_000

// Keep only raw text and its provenance. Neither audio nor later recognition
// results are part of the context sent to either model.
export class TranscriptHistory {
  private readonly entries: Array<{ at: number, turn: TranscriptTurn }> = []

  constructor(
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  add({ id, text, transmissionId, partIndex }: TranscriptTurn): void {
    if (!text)
      return
    this.entries.push({ at: this.now(), turn: { id, text, transmissionId, partIndex } })
    if (this.entries.length > MAX_TURNS)
      this.entries.shift()
  }

  asrContext(budget: number = ASR_CONTEXT_BUDGET): string | undefined {
    const turns = this.recentTurns(budget)
    if (turns.length > 0)
      return turns.map(turn => turn.text).join('\n')
    // ASR can use the tail of a single oversized transcript.
    return budget > 0 ? this.entries.at(-1)?.turn.text.slice(-budget) : undefined
  }

  llmTurns(budget: number = LLM_HISTORY_BUDGET): TranscriptTurn[] {
    return this.recentTurns(budget).map(turn => ({ ...turn }))
  }

  // Keep a chronological suffix of complete turns. A truncated LLM quote
  // would invent evidence that cannot be verified against the original text.
  private recentTurns(budget: number): TranscriptTurn[] {
    const cutoff = this.now() - this.windowMs
    while (this.entries.length > 0 && this.entries[0]!.at < cutoff)
      this.entries.shift()

    const turns: TranscriptTurn[] = []
    for (let index = this.entries.length - 1; index >= 0; index--) {
      const { turn } = this.entries[index]!
      const size = turn.text.length + (turns.length > 0 ? 1 : 0)
      if (size > budget)
        break
      turns.push(turn)
      budget -= size
    }
    return turns.reverse()
  }
}
