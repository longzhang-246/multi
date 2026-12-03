// The original arbitrary-path host is retired. Keep the callable signature for
// existing integrations so an old client fails before loading any module.
export interface PluginHostResult {
  ok: boolean; output?: unknown; error?: string; stdout: string; stderr: string; exitCode: number | null;
}
export async function runPluginProcess(_entry: string, _input: unknown, _timeout?: number, _signal?: AbortSignal): Promise<PluginHostResult> {
  throw new Error('PLUGIN_AUTHORIZATION_REQUIRED');
}
