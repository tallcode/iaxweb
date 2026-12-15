export function fileErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

export function isMissingFile(error: unknown): boolean {
  return fileErrorCode(error) === 'ENOENT'
}
