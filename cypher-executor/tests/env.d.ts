/**
 * vitest-pool-workers 的 `cloudflare:test` `env`/`ProvidedEnv` 型別合併宣告。
 * 讓 tests/*.test.ts 裡 `import { env } from 'cloudflare:test'` 拿到跟正式 Bindings
 * 一致的型別（credential-store-migration T8/T9 測試需要 env.CREDENTIALS_DB / CREDENTIALS_KV）。
 */
import type { Bindings } from '../src/types';

declare module 'cloudflare:test' {
  interface ProvidedEnv extends Bindings {}
}
