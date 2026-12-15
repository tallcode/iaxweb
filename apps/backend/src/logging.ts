export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Local-time stamp for AI log lines: [YYMMdd HH:mm:ss].
export function logTimestamp(date: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `[${pad(date.getFullYear() % 100)}${pad(date.getMonth() + 1)}${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}]`
}
