---
tags: [arcrun, 測試]
gloss: 一張測沙箱用的示範卡片。
pipeline_candidate: true
---
# 沙箱示範卡

← [[notes/00-INDEX]]

這張卡引用了 [[notes/arcrun-runtime]] 與 [[notes/quickjs-sandbox]]。

## 實體

- **QuickJS**（quickjs／qjs）— 小型 JS 直譯器，可編成 wasm。
- **wazero** — Go 寫的 WASI runtime。
- **workerd** — Cloudflare Worker 的開源 runtime。

## 關聯

### 內文知識關係
- QuickJS >> 編譯成 >> wasm
- workerd >> 執行 >> wasm

### 卡片關係
- [[沙箱示範卡]] >> 依賴 >> [[notes/arcrun-runtime]]
