/**
 * arcrun API component Worker (http_request)
 *
 * POST / → JSON input → WASM (WASI preview1 stdin/stdout) → JSON output
 *
 * host function: http_request（fetch → 回 response body 原文）
 * 此 Worker 不做 credential 注入，只提供通用 HTTP 能力。
 */

import componentWasm from '../component.wasm' assert { type: 'webassembly' };
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createWasiShim, type WasiHostFunctions } from '../../../cypher-executor/src/lib/wasi-shim';

const app = new Hono();
app.use('*', cors());

app.get('/', (c) => c.json({ ok: true, component: 'http_request' }));

app.post('/', async (c) => {
  let input: unknown;
  try {
    input = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'request body must be JSON' }, 400);
  }

  try {
    const result = await runWasm(input);
    return c.json(result);
  } catch (e) {
    return c.json(
      { success: false, error: e instanceof Error ? e.message : String(e) },
      500,
    );
  }
});

export default app;

// ── WASM runner ──────────────────────────────────────────────────────────────

async function runWasm(input: unknown): Promise<unknown> {
  const hostFunctions: WasiHostFunctions = {
    http_request: async (url, method, headersJson, body) => {
      const headers: Record<string, string> = {};
      if (headersJson) {
        try {
          const parsed = JSON.parse(headersJson);
          if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
              if (typeof v === 'string') headers[k] = v;
            }
          }
        } catch {
          // ignore header parse errors
        }
      }
      const init: RequestInit = { method, headers };
      if (body && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
        init.body = body;
      }
      const res = await fetch(url, init);
      const text = await res.text();
      // 修架構債（main.go:112）：host function 原本只回 body，丟掉 HTTP status code，
      // 導致 4xx/5xx（如 Notion 401）被零件判成 success → 引擎對失敗報告成功（系統假綠根因）。
      // 修法：非 2xx 包成帶 "error" key 的 envelope，讓所有消費零件既有的 parsed["error"] 判定
      // 鏈正確識別失敗（2xx 維持原樣回 body 原文，向後相容不破壞 happy path）。
      if (!res.ok) {
        return JSON.stringify({
          error: `HTTP ${res.status}`,
          status: res.status,
          body: text,
        });
      }
      return text;
    },
  };

  const shim = createWasiShim(JSON.stringify(input), hostFunctions);

  const instance = await WebAssembly.instantiate(
    componentWasm as WebAssembly.Module,
    shim.imports,
  );
  shim.setMemory(instance.exports.memory as WebAssembly.Memory);
  await shim.run(instance);

  const stdout = shim.getStdout().trim();
  const stderr = shim.getStderr().trim();
  if (stderr) console.error('[http_request wasm stderr]', stderr);
  if (!stdout) throw new Error('WASM component produced no output');
  return JSON.parse(stdout);
}
