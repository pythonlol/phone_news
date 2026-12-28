import { sleep } from './utils.mjs';

export const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

export class HttpError extends Error {
  constructor(message, { status, url } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
  }
}

/**
 * Fetch text with timeout, retries, and conditional request support.
 * Returns { status, ok, notModified, text, headers: { etag, lastModified }, url }.
 */
export async function fetchText(url, options = {}) {
  const {
    headers = {},
    timeoutMs = 12000,
    retries = 1,
    fetchImpl = globalThis.fetch,
    retryDelayMs = 400
  } = options;
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': DEFAULT_UA,
          'accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, */*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
          ...headers
        }
      });
      const status = Number(res.status);
      const respHeaders = {
        etag: typeof res.headers?.get === 'function' ? res.headers.get('etag') : null,
        lastModified: typeof res.headers?.get === 'function' ? res.headers.get('last-modified') : null
      };
      if (status === 304) {
        return { status, ok: true, notModified: true, text: '', headers: respHeaders, url: res.url || url };
      }
      if (status >= 500 && attempt < retries) {
        if (typeof res.text === 'function') await res.text().catch(() => '');
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      const text = await res.text();
      return { status, ok: status >= 200 && status < 300, notModified: false, text, headers: respHeaders, url: res.url || url };
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('请求失败: ' + url);
}
