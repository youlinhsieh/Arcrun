#!/usr/bin/env node
/**
 * compile-workflows.mjs — 打包期（非 runtime）把 5 條 RAG workflow 的 .local.yaml
 * 預編成 src/workflows.json，讓「零依賴」的安裝器 worker 不必在 runtime 帶 YAML parser。
 *
 * ⚠️ 不重寫 RAG 邏輯：只把既有 workflows/*.local.yaml 的 { name, description, flow, config }
 *    原封抽出成 JSON，__PLACEHOLDER__ 佔位一律保留（安裝器 worker 在 /api/finish 時才依實例
 *    值代換，手法對齊 install/push-demo-workflow.sh）。這是「搬運」，不是「產生」。
 *
 * 血統：install/push-demo-workflow.sh（python + pyyaml 讀 yaml → /cypher/search → /webhooks/named）。
 *   本檔只負責前半「讀 yaml → 抽 flow/config」，後半的推送搬進 worker。
 *
 * 用法：node installer/scripts/compile-workflows.mjs
 *   需 python3 + pyyaml（與 push-demo-workflow.sh 相同前置）。輸出 installer/src/workflows.json。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ragRoot = join(here, '..', '..');            // arcrun-rag repo 根
const wfDir = join(ragRoot, 'workflows');
const outPath = join(here, '..', 'src', 'workflows.json');

// 推送順序＝cf-install-guide.md §4：graph-neighbors → rag-chat → rag-extract →
//   rag-extract-one → rag-ingest-cards（design task 13 的 5 條）。
const FILES = [
  'graph-neighbors.local.yaml',
  'rag-chat.local.yaml',
  'rag-extract.local.yaml',
  'rag-extract-one.local.yaml',
  'rag-ingest-cards.local.yaml',
];

const py = `
import json, sys, yaml
out = []
for path in sys.argv[1:]:
    with open(path) as f:
        wf = yaml.safe_load(f)
    raw = open(path).read()
    import re
    tokens = sorted(set(re.findall(r'__[A-Z0-9_]+__', raw)))
    out.append({
        "file": path.split('/')[-1],
        "name": wf.get("name"),
        "description": wf.get("description", ""),
        "flow": wf.get("flow", []),
        "config": wf.get("config") or {},
        "placeholders": tokens,
    })
print(json.dumps(out, ensure_ascii=False, indent=2))
`;

const paths = FILES.map((f) => join(wfDir, f));
const json = execFileSync('python3', ['-c', py, ...paths], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, json.trimEnd() + '\n', 'utf8');
const parsed = JSON.parse(json);
console.log(`✓ 編出 ${parsed.length} 條 workflow → ${outPath}`);
for (const w of parsed) {
  console.log(`  · ${w.name.padEnd(18)} flow=${w.flow.length} 步  config keys=${Object.keys(w.config).length}  佔位=${w.placeholders.length}`);
}
