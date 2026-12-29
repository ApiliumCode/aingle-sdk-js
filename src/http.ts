import { AIngleError } from './types/index.js';

/** The deadline covers the body as well as the response headers. */
export async function requestJson(
  url: string,
  init: RequestInit,
  timeoutMs?: number,
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer =
    timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    const { status, statusText } = response;
    let body;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      if (response.ok) throw new AIngleError(status, 'Invalid JSON response');
    }
    if (!response.ok) {
      const message = body?.message ?? body?.error;
      throw new AIngleError(
        status,
        typeof message === 'string' ? message : text || statusText || `HTTP ${status}`,
      );
    }
    return { status, body };
  } catch (error) {
    if (error instanceof AIngleError) throw error;
    if (controller.signal.aborted)
      throw new AIngleError(0, `Request timed out after ${timeoutMs}ms`);
    throw new AIngleError(0, error instanceof Error ? error.message : 'Network request failed');
  } finally {
    clearTimeout(timer);
  }
}
