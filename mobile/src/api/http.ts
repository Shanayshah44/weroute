/**
 * Minimal HTTP helper on top of XMLHttpRequest. Unlike fetch + AbortController + setTimeout, the timeout is
 * enforced by the native networking layer (OkHttp on Android, NSURLSession on iOS). That matters because
 * Android pauses JavaScript timers while the app is in the background – exactly when location uploads run –
 * so a JS-timer timeout could leave a request on a dead connection hanging and block every later upload.
 */
export interface HttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface HttpResponse {
  status: number;
  /** Parsed JSON body, or null for empty / non-JSON responses. */
  body: unknown;
}

export class HttpFailure extends Error {
  readonly kind: 'network' | 'timeout';

  constructor(kind: 'network' | 'timeout') {
    super(kind === 'timeout' ? 'Request timed out' : 'Network request failed');
    this.name = 'HttpFailure';
    this.kind = kind;
  }
}

export function httpRequest(req: HttpRequest): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(req.method, req.url);
    for (const [name, value] of Object.entries(req.headers)) xhr.setRequestHeader(name, value);
    xhr.timeout = req.timeoutMs;
    xhr.onload = () => {
      let body: unknown = null;
      if (xhr.responseText) {
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          // Non-JSON body (e.g. a proxy error page).
        }
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => reject(new HttpFailure('network'));
    xhr.ontimeout = () => reject(new HttpFailure('timeout'));
    xhr.send(req.body ?? null);
  });
}
