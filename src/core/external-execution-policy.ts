export const HOST_EXECUTION_DENIED = 'EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION';

/** Mode B stays disabled until a broker can prove the external program boundary. */
export function assertHostExecutionDisabled(): void {
  throw new Error(HOST_EXECUTION_DENIED);
}

export function assertLegacyExternalExecution(_dataDir: string): void {
  assertHostExecutionDisabled();
}
