// /authorize 同意頁：極簡單檔 HTML，要求輸入 owner 祕密才發碼。零外部資源。
// 所有反射進 HTML 的 OAuth 參數都 escape，防 XSS（redirect_uri / state / client_id 由外部帶入）。

/** HTML attribute / text 跳脫。 */
export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 同意頁需要 round-trip 回 POST /authorize 的隱藏欄位。 */
export interface ConsentParams {
  client_id: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
  code_challenge_method: string;
  scope: string;
  resource: string;
}

function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
}

/**
 * 同意頁 HTML。`error` 有值時（如祕密錯誤）顯示紅字，但仍保留隱藏欄位讓 owner 重試。
 */
export function consentPage(p: ConsentParams, error?: string): string {
  const fields = [
    hidden("client_id", p.client_id),
    hidden("redirect_uri", p.redirect_uri),
    hidden("state", p.state),
    hidden("code_challenge", p.code_challenge),
    hidden("code_challenge_method", p.code_challenge_method),
    hidden("scope", p.scope),
    hidden("resource", p.resource),
  ].join("\n      ");

  const errBlock = error
    ? `<p class="err" role="alert">${esc(error)}</p>`
    : "";

  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Arcrun MCP 授權</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, "Segoe UI", system-ui, sans-serif; max-width: 26rem;
         margin: 4rem auto; padding: 0 1.25rem; line-height: 1.6; }
  h1 { font-size: 1.25rem; }
  p.desc { color: #666; font-size: .95rem; }
  code { background: rgba(127,127,127,.15); padding: .1rem .35rem; border-radius: .25rem;
         font-size: .85rem; word-break: break-all; }
  label { display: block; margin: 1.25rem 0 .35rem; font-weight: 600; }
  input[type=password] { width: 100%; padding: .6rem .7rem; font-size: 1rem;
         border: 1px solid #8888; border-radius: .5rem; box-sizing: border-box; }
  button { margin-top: 1.25rem; width: 100%; padding: .7rem; font-size: 1rem; font-weight: 600;
           border: 0; border-radius: .5rem; background: #8a5f1e; color: #fff; cursor: pointer; }
  button:hover { background: #6f4c18; }
  p.err { color: #c0392b; font-weight: 600; }
  p.foot { color: #999; font-size: .8rem; margin-top: 2rem; }
</style>
</head>
<body>
  <h1>Arcrun MCP 授權</h1>
  <p class="desc">應用程式 <code>${esc(p.client_id)}</code> 想連上你的 Arcrun MCP，
     這會讓它能<strong>讀寫你的 KBDB 全部資料</strong>。</p>
  ${errBlock}
  <form method="POST" action="/authorize">
      ${fields}
    <label for="owner_secret">Owner 祕密</label>
    <input id="owner_secret" name="owner_secret" type="password" autocomplete="off"
           autofocus required placeholder="只有你知道的祕密">
    <button type="submit">授權連線</button>
  </form>
  <p class="foot">祕密不正確不會發出授權碼。此頁不儲存你的輸入。</p>
</body>
</html>`;
}
