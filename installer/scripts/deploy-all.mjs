#!/usr/bin/env node
/**
 * deploy-all.mjs — 一鍵安裝器的「施工隊」腳本（在 Cloudflare Workers Builds 容器內跑）。
 *
 * 定位（one-click-installer-design.md C 段）：
 *   這**不是**新 workflow、也**不重寫**任何 RAG 業務邏輯。它是把 Arcrun CLI 既有的
 *   `cli/src/lib/deploy.ts::downloadAndDeploy` 產品化——改裝成**非互動、env 驅動、讀本地 repo 樹**
 *   的獨立 mjs，好在 Builds 容器（有 Node + wrangler + Scripts:Edit token）裡跑，部署平台本體的
 *   24 個 worker（19 個預編譯 wasm 零件 + code 沙箱 + cypher/registry/kbdb/mcp 引擎）。
 *
 * 與 deploy.ts 的差異（刻意）：
 *   - 不下載 Gitea tarball：Builds 容器裡 repo 已在（用戶 fork 的完整鏡像，含 .component-builds/*.wasm）。
 *     改成讀 ARCRUN_REPO_ROOT（或自動往上找含 .component-builds 的目錄）。
 *   - 不讀 ~/.arcrun manifest、不互動提示：所有輸入走環境變數。
 *   - 保留 deploy.ts 的注入邏輯逐字對齊：injectWranglerConfig（KV id / WORKER_SUBDOMAIN /
 *     CF_ACCOUNT_ID / D1 database_id / MULTI_TENANT / KBDB_BASE_URL）+ stripOfficialOnlyBindings
 *     （routes/r2_buckets/ai）+ tier1 先 tier2 後的順序。
 *
 * 環境變數：
 *   CLOUDFLARE_API_TOKEN  必填（實際部署時）；Builds 自動 token 或用戶自備
 *   CF_ACCOUNT_ID         必填；注入各 worker CF_ACCOUNT_ID var
 *   WORKER_SUBDOMAIN      workers.dev subdomain（如 uncle6-me），注入 cypher WORKER_SUBDOMAIN / KBDB_BASE_URL
 *   D1_DATABASE_ID        arcrun-kbdb 的 D1 id（button 開通後取得），注入 kbdb toml
 *   KV_<BINDING>          9 把 KV 的 namespace id，逐把一個 env（見 REQUIRED_KV_NAMESPACES）
 *                         例：KV_WEBHOOKS、KV_CREDENTIALS_KV、KV_RECIPES …
 *   ARCRUN_REPO_ROOT      Arcrun 部署物 repo 根（含 .component-builds/）；不設則自動偵測
 *   KBDB_EMBED            'true' → 取消 kbdb vectorize/ai 註解（語義查詢；預設關）
 *   DRY_RUN              'true' → 只印「將部署 N 個 worker + 注入摘要」不真部署（離線驗收用）
 *
 * 離線驗收：DRY_RUN=true node deploy-all.mjs → 印部署清單 + 每個 worker 注入後 config 摘要，
 *   證明清單完整（對照 deploy.ts REQUIRED_KV_NAMESPACES=9、24 worker）。輸出存 DRYRUN-SAMPLE.txt。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── 常數（逐字對齊 Arcrun/cli/src/lib/deploy.ts）────────────────────────────────

/** init 要建立、且各 worker toml 需注入 id 的 9 把 KV namespace（title = binding 名）。 */
export const REQUIRED_KV_NAMESPACES = [
  'WEBHOOKS',
  'CREDENTIALS_KV',
  'RECIPES',
  'USERS_KV',
  'SESSIONS_KV',
  'ANALYTICS_KV',
  'EXEC_CONTEXT',
  'SUBMISSIONS_KV',
  'OAUTH_KV',
];

/**
 * 共享部署依賴（逐字對齊 deploy.ts SHARED_DEPLOY_DEPS）：24 個 worker 的 runtime dep（hono…）+ wrangler。
 * 在 repo root 裝「一次」，各 worker 目錄靠 node 往上 resolve（.component-builds/* 與 tier2 引擎皆在 root 之下）。
 * 少了這步，wrangler deploy 會全數 `Could not resolve "hono"`（e2e 2026-07-20 youlin 實撞）。
 */
export const SHARED_DEPLOY_DEPS = {
  hono: '^4.7.0',
  wrangler: '^4.0.0',
  zod: '^3.23.0',
  '@hono/zod-openapi': '^0.18.0',
  '@modelcontextprotocol/sdk': '^1.0.0',
  'js-yaml': '^4.1.0',
  yaml: '^2.4.0',
  'quickjs-emscripten-core': '^0.31.0',
  '@jitl/quickjs-wasmfile-release-sync': '^0.32.0',
};

/** 自足 Worker 零件（非 TinyGo-wasm 家族）：目錄相對 root + 必要產物 gate。目前只有 code。 */
const SELF_CONTAINED_COMPONENT_WORKERS = [
  { dir: ['registry', 'components', 'code'], requires: [['vendor', 'quickjs.wasm']] },
];

/** tier2 引擎（順序：cypher → registry → kbdb → mcp）。 */
const TIER2_WORKERS = ['cypher-executor', 'registry', 'kbdb', 'mcp'];

// ── 注入純函式（逐字對齊 deploy.ts；export 供離線測試）──────────────────────────

/**
 * self-hosted：確保 worker [vars] 有 `MULTI_TENANT = "false"`。四種既有狀態處理同 deploy.ts。
 */
export function injectMultiTenant(toml) {
  if (/^\s*MULTI_TENANT\s*=/m.test(toml)) {
    return toml.replace(/^(\s*MULTI_TENANT\s*=\s*")[^"]*(".*)$/m, `$1false$2`);
  }
  if (/^\s*#\s*MULTI_TENANT\s*=/m.test(toml)) {
    return toml.replace(/^(\s*)#\s*(MULTI_TENANT\s*=\s*)"[^"]*"(.*)$/m, `$1$2"false"$3`);
  }
  if (/^\s*\[vars\]\s*$/m.test(toml)) {
    return toml.replace(
      /^(\s*\[vars\]\s*)$/m,
      `$1\nMULTI_TENANT = "false"  # self-hosted 單租戶（installer 注入，mcp-account-source §5.5）`,
    );
  }
  return toml;
}

/**
 * 移除 self-hosted fork 帳號沒有、會導致 wrangler deploy 失敗的官方專屬 TOML 區塊：
 *   [[routes]]（無 arcrun.dev zone）、[[r2_buckets]]（dead storage + 綁卡）、[ai]（免費帳號未必啟用）。
 * 回傳 { toml, stripped:[...] }（stripped 供 dry-run 摘要）。
 */
export function stripOfficialOnlyBindings(toml) {
  const lines = toml.split('\n');
  const out = [];
  const stripped = [];
  let skipping = false;
  const isBlockHeader = (l) => /^\s*\[\[?(routes|r2_buckets|ai)\]?\]\s*$/.test(l);
  for (const line of lines) {
    if (isBlockHeader(line)) {
      skipping = true;
      stripped.push(line.trim());
      continue;
    }
    if (skipping) {
      if (/^\s*\[/.test(line)) {
        skipping = false;
      } else if (line.trim() === '') {
        skipping = false;
        continue;
      } else {
        continue;
      }
    }
    out.push(line);
  }
  return { toml: out.join('\n'), stripped };
}

/**
 * 注入用戶資源 id 到一份 wrangler.toml（純函式，回傳 { toml, summary }）。
 * 對齊 deploy.ts::injectWranglerConfig 的每一步。ctx = { accountId, workerSubdomain,
 *   kvNamespaceIds, d1DatabaseId, kbdbEmbed }。
 */
export function injectWranglerConfig(rawToml, ctx) {
  let toml = rawToml;
  const summary = { kvInjected: [], subdomain: false, accountId: false, d1: false, multiTenant: false, kbdbBaseUrl: false, embed: false, stripped: [] };

  // KV binding id 注入
  for (const [binding, id] of Object.entries(ctx.kvNamespaceIds)) {
    if (!id) continue;
    const re = new RegExp(`(binding\\s*=\\s*"${binding}"\\s*\\n\\s*id\\s*=\\s*")[^"]*(")`, 'g');
    if (re.test(toml)) {
      summary.kvInjected.push(binding);
      toml = toml.replace(
        new RegExp(`(binding\\s*=\\s*"${binding}"\\s*\\n\\s*id\\s*=\\s*")[^"]*(")`, 'g'),
        `$1${id}$2`,
      );
    }
  }

  // cypher WORKER_SUBDOMAIN
  if (ctx.workerSubdomain && /WORKER_SUBDOMAIN/.test(toml)) {
    toml = toml.replace(/(WORKER_SUBDOMAIN\s*=\s*")[^"]*(")/, `$1${ctx.workerSubdomain}$2`);
    summary.subdomain = true;
  }
  // CF_ACCOUNT_ID var
  if (ctx.accountId && /CF_ACCOUNT_ID/.test(toml)) {
    toml = toml.replace(/(CF_ACCOUNT_ID\s*=\s*")[^"]*(")/, `$1${ctx.accountId}$2`);
    summary.accountId = true;
  }
  // D1 database_id
  if (ctx.d1DatabaseId && /database_id\s*=/.test(toml)) {
    toml = toml.replace(/(database_id\s*=\s*")[^"]*(")/, `$1${ctx.d1DatabaseId}$2`);
    summary.d1 = true;
  }
  // self-hosted 恆為單租戶：MULTI_TENANT + KBDB_BASE_URL
  if (/MULTI_TENANT/.test(toml) || /\[vars\]/.test(toml)) {
    const before = toml;
    toml = injectMultiTenant(toml);
    if (before !== toml || /MULTI_TENANT\s*=\s*"false"/.test(toml)) summary.multiTenant = true;
  }
  if (ctx.workerSubdomain && /KBDB_BASE_URL/.test(toml)) {
    toml = toml.replace(
      /(KBDB_BASE_URL\s*=\s*")[^"]*(")/,
      `$1https://arcrun-kbdb.${ctx.workerSubdomain}.workers.dev$2`,
    );
    summary.kbdbBaseUrl = true;
  }

  // strip 官方專屬綁定（必須在注入 embed 之前）
  const s = stripOfficialOnlyBindings(toml);
  toml = s.toml;
  summary.stripped = s.stripped;

  // 語義查詢：取消 kbdb 的 vectorize/ai 註解
  if (ctx.kbdbEmbed) {
    const before = toml;
    toml = toml.replace(
      /# (\[\[vectorize\]\])\n# (binding = "VECTORIZE")\n# (index_name = "[^"]*")/,
      '$1\n$2\n$3',
    );
    toml = toml.replace(/# (\[ai\])\n# (binding = "AI")/, '$1\n$2');
    if (before !== toml) summary.embed = true;
  }

  return { toml, summary };
}

// ── repo 樹掃描 ────────────────────────────────────────────────────────────────

/** 找 Arcrun 部署物 repo 根（含 .component-builds/）。ARCRUN_REPO_ROOT 優先，否則自 cwd/腳本位置往上找。 */
export function findRepoRoot() {
  if (process.env.ARCRUN_REPO_ROOT) {
    const r = process.env.ARCRUN_REPO_ROOT;
    if (existsSync(join(r, '.component-builds'))) return r;
    throw new Error(`ARCRUN_REPO_ROOT=${r} 下找不到 .component-builds/`);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [process.cwd(), join(here, '..', '..'), join(here, '..', '..', '..')];
  const seen = new Set();
  for (let base of candidates) {
    for (let i = 0; i < 6; i++) {
      base = base || '/';
      if (seen.has(base)) break;
      seen.add(base);
      if (existsSync(join(base, '.component-builds'))) return base;
      const parent = dirname(base);
      if (parent === base) break;
      base = parent;
    }
  }
  throw new Error('找不到含 .component-builds/ 的 repo 根；請設 ARCRUN_REPO_ROOT');
}

/** 掃 tier1（.component-builds/* 有 wasm + 自足 code）與 tier2（4 引擎）。對齊 deploy.ts::discoverWorkerDirs。 */
export function discoverWorkerDirs(root) {
  const tier1 = [];
  const tier2 = [];
  const cbRoot = join(root, '.component-builds');
  if (existsSync(cbRoot)) {
    for (const name of readdirSync(cbRoot).sort()) {
      const dir = join(cbRoot, name);
      if (existsSync(join(dir, 'wrangler.toml')) && existsSync(join(dir, 'component.wasm'))) {
        tier1.push(dir);
      }
    }
  }
  for (const { dir: rel, requires } of SELF_CONTAINED_COMPONENT_WORKERS) {
    const dir = join(root, ...rel);
    const complete = existsSync(join(dir, 'wrangler.toml')) && requires.every((r) => existsSync(join(dir, ...r)));
    if (complete) tier1.push(dir);
  }
  for (const name of TIER2_WORKERS) {
    const dir = join(root, name);
    if (existsSync(join(dir, 'wrangler.toml'))) tier2.push(dir);
  }
  return { tier1, tier2 };
}

// ── ctx 組裝（全 env）─────────────────────────────────────────────────────────

export function buildContextFromEnv(env = process.env) {
  const kvNamespaceIds = {};
  const missingKv = [];
  for (const title of REQUIRED_KV_NAMESPACES) {
    const v = env[`KV_${title}`];
    if (v) kvNamespaceIds[title] = v;
    else missingKv.push(title);
  }
  return {
    accountId: env.CF_ACCOUNT_ID || '',
    apiToken: env.CLOUDFLARE_API_TOKEN || '',
    workerSubdomain: env.WORKER_SUBDOMAIN || '',
    d1DatabaseId: env.D1_DATABASE_ID || '',
    kbdbEmbed: env.KBDB_EMBED === 'true',
    kvNamespaceIds,
    missingKv,
    dryRun: env.DRY_RUN === 'true',
  };
}

// ── 主流程 ─────────────────────────────────────────────────────────────────────

function labelOf(dir) {
  return dir.replace(/^.*\.component-builds\//, '').replace(/^.*\//, '');
}

async function main() {
  const ctx = buildContextFromEnv();
  const root = findRepoRoot();
  const { tier1, tier2 } = discoverWorkerDirs(root);
  const allDirs = [...tier1, ...tier2];

  console.log(`[deploy-all] repo root: ${root}`);
  console.log(`[deploy-all] mode: ${ctx.dryRun ? 'DRY-RUN（不真部署）' : 'DEPLOY'}`);
  console.log(`[deploy-all] tier1（零件）: ${tier1.length}｜tier2（引擎）: ${tier2.length}｜合計: ${allDirs.length} worker`);
  console.log(`[deploy-all] KV 提供: ${Object.keys(ctx.kvNamespaceIds).length}/${REQUIRED_KV_NAMESPACES.length}` +
    (ctx.missingKv.length ? `（缺 env: ${ctx.missingKv.map((t) => `KV_${t}`).join(', ')}）` : '（齊）'));
  console.log(`[deploy-all] D1 id: ${ctx.d1DatabaseId ? '有' : '缺'}｜subdomain: ${ctx.workerSubdomain || '缺'}｜embed: ${ctx.kbdbEmbed}`);
  console.log('');

  // 前置檢查（非 dry-run 才強制）
  if (!ctx.dryRun) {
    const fatal = [];
    if (!ctx.apiToken) fatal.push('CLOUDFLARE_API_TOKEN');
    if (!ctx.accountId) fatal.push('CF_ACCOUNT_ID');
    if (ctx.missingKv.length) fatal.push(...ctx.missingKv.map((t) => `KV_${t}`));
    if (fatal.length) {
      console.error(`[deploy-all] ✗ 缺必要環境變數：${fatal.join(', ')}`);
      process.exit(1);
    }
    try {
      execFileSync('npx', ['wrangler', '--version'], { stdio: 'ignore' });
    } catch {
      console.error('[deploy-all] ✗ 找不到 wrangler（Builds 容器應內建；本地測試需 npx wrangler 可用）');
      process.exit(1);
    }
  }

  if (allDirs.length === 0) {
    console.error('[deploy-all] ✗ 掃不到任何 worker（root 錯誤或鏡像缺 .component-builds wasm）');
    process.exit(1);
  }

  // 2.5 共享部署依賴：repo root 裝一次（對齊 deploy.ts §2.5）。少了它 24 worker 的 wrangler deploy
  //     會全數 `Could not resolve "hono"`（e2e 2026-07-20 youlin 實撞的 installer bug）。
  //     失敗不致命：sharedBin 留空 → 迴圈退回各 worker 自裝。DRY_RUN 跳過。
  let sharedBin = '';
  if (!ctx.dryRun) {
    try {
      process.stdout.write('[deploy-all] 安裝共享部署依賴（一次，取代每個 worker 各裝）...');
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ name: 'arcrun-deploy-shared', private: true, type: 'module', dependencies: SHARED_DEPLOY_DEPS }),
      );
      execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
      const bin = join(root, 'node_modules', '.bin', 'wrangler');
      sharedBin = existsSync(bin) ? bin : '';
      console.log(sharedBin ? ' ✓' : ' ⚠ 退回各 worker 自裝');
    } catch (e) {
      const tail = (e && e.stderr ? e.stderr.toString() : '').trim().split('\n').slice(-2).join(' | ').slice(0, 200);
      console.log(` ⚠ 共享安裝失敗，退回各 worker 自裝${tail ? `：${tail}` : ''}`);
    }
  }

  const failures = [];
  let deployed = 0;

  for (let i = 0; i < allDirs.length; i++) {
    const dir = allDirs[i];
    const tomlPath = join(dir, 'wrangler.toml');
    const label = labelOf(dir);
    const tier = i < tier1.length ? 'tier1' : 'tier2';
    if (!existsSync(tomlPath)) {
      failures.push(`${label}: 缺 wrangler.toml`);
      continue;
    }
    const raw = readFileSync(tomlPath, 'utf8');
    const { toml, summary } = injectWranglerConfig(raw, ctx);

    const bits = [
      `KV注入 ${summary.kvInjected.length}`,
      summary.subdomain ? 'subdomain✓' : null,
      summary.accountId ? 'CF_ACCOUNT_ID✓' : null,
      summary.d1 ? 'D1✓' : null,
      summary.multiTenant ? 'MULTI_TENANT=false' : null,
      summary.kbdbBaseUrl ? 'KBDB_BASE_URL✓' : null,
      summary.embed ? 'embed✓' : null,
      summary.stripped.length ? `strip[${summary.stripped.join(',')}]` : null,
    ].filter(Boolean).join(' · ');
    console.log(`  [${String(i + 1).padStart(2)}/${allDirs.length}] ${tier} ${label.padEnd(22)} ${bits}`);

    if (ctx.dryRun) continue;

    // 真部署：寫回注入後 toml（容器內鏡像副本，非用戶 repo）→ wrangler deploy
    // 有 sharedBin＝用 root 共享 wrangler（deps 往上 resolve）；否則 fallback 各 worker 自裝一次（對齊 deploy.ts::runWranglerDeploy）
    try {
      writeFileSync(tomlPath, toml, 'utf8');
      if (!sharedBin && existsSync(join(dir, 'package.json'))) {
        const installer = existsSync(join(dir, 'pnpm-lock.yaml'))
          ? ['pnpm', ['install', '--frozen-lockfile']]
          : ['npm', ['install', '--no-audit', '--no-fund']];
        execFileSync(installer[0], installer[1], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
      }
      const wranglerCmd = sharedBin || 'npx';
      const wranglerArgs = sharedBin ? ['deploy'] : ['wrangler', 'deploy'];
      execFileSync(wranglerCmd, wranglerArgs, {
        cwd: dir,
        stdio: ['ignore', 'inherit', 'inherit'],
        env: { ...process.env, CLOUDFLARE_API_TOKEN: ctx.apiToken, CLOUDFLARE_ACCOUNT_ID: ctx.accountId },
      });
      deployed++;
    } catch (e) {
      failures.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  console.log('');
  if (ctx.dryRun) {
    // 離線驗收斷言
    const okCount = allDirs.length === 24;
    const okKv = REQUIRED_KV_NAMESPACES.length === 9;
    console.log(`[deploy-all] DRY-RUN 完成。斷言：worker=${allDirs.length}（期望 24 → ${okCount ? 'PASS' : 'FAIL'}）` +
      `｜REQUIRED_KV=${REQUIRED_KV_NAMESPACES.length}（期望 9 → ${okKv ? 'PASS' : 'FAIL'}）`);
    if (!okCount || !okKv) process.exit(1);
    return;
  }

  if (failures.length) {
    console.error(`[deploy-all] ⚠ 部署 ${deployed}/${allDirs.length} 成功，${failures.length} 失敗（誠實回報，未假綠）：`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log(`[deploy-all] ✓ ${deployed} 個 worker 全部部署成功。`);
}

// 只有被直接執行才跑 main（被 import 當測試模組時不跑）
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`[deploy-all] ✗ ${e instanceof Error ? e.stack : e}`);
    process.exit(1);
  });
}
