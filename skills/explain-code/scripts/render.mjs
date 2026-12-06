#!/usr/bin/env node
// explain.json と本文HTMLを読み、本文とコードのサイドバーを並べて読める1つのHTMLを書き出す。
// HTMLは外部を何も読み込まずに表示できる。色分けは生成時に済ませて style に書き込み、CSSとJSも埋め込む。
// 使い方: `node render.mjs <explain.json> <out.html>`。snippets の file は実行するディレクトリからのパスで解決する
// データの形が外れている、行範囲がファイルに無い、本文のリンク先が無いといった場合はエラーで止まる。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { createHighlighter, THEME } = await import(join(here, "../vendor/highlight.mjs"));

const LANG_BY_EXT = {
  ".go": "go",
  ".ts": "typescript", ".mts": "typescript", ".cts": "typescript",
  ".tsx": "tsx", ".jsx": "tsx",
  ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".json": "json",
  ".sql": "sql",
  ".py": "python",
  ".yaml": "yaml", ".yml": "yaml",
  ".proto": "proto",
  ".css": "css",
};
// 表示時に別のファイルを読み込む記述。1ファイルで完結させるため。<a href> は読み込まないので許す。
const EXTERNAL_REF = /<[a-z][^>]*\ssrc\s*=\s*["']?(?!data:)|<link\b[^>]*\shref\s*=|@import|url\(\s*['"]?\s*(https?:|\/\/)/i;
const PLACES = ["eol", "before"];

// ---- データの検査 ----

function validate(spec, bodyHtml) {
  const errors = [];
  const err = (at, msg) => errors.push(`${at}: ${msg}`);
  const isStr = (v) => typeof v === "string" && v.length > 0;
  const isLine = (v) => Number.isInteger(v) && v >= 1;

  if (!isStr(spec.title)) err("title", "文字列が必要");
  if (!isStr(spec.body)) err("body", "本文HTMLのパスが必要");
  if (!Array.isArray(spec.snippets)) {
    err("snippets", "配列が必要");
    return errors;
  }

  const ids = new Set();
  spec.snippets.forEach((s, i) => {
    const at = `snippets[${i}]`;
    if (!isStr(s.id)) err(`${at}.id`, "文字列が必要");
    else if (ids.has(s.id)) err(`${at}.id`, `"${s.id}" が重複している`);
    else ids.add(s.id);
    if (!isStr(s.title)) err(`${at}.title`, "文字列が必要");
    if ((s.file === undefined) === (s.code === undefined)) return err(at, "file（実在するコード）か code（提案コード）のどちらか一方が必要");
    if (s.code !== undefined) {
      if (!isStr(s.code)) return err(`${at}.code`, "文字列が必要");
      if (!isStr(s.lang)) err(`${at}.lang`, "提案コードの言語（tsx・go など）が必要");
      for (const k of ["rev", "from", "to"]) if (s[k] !== undefined) err(`${at}.${k}`, "提案コードには指定できない");
    } else {
      if (!isStr(s.file)) return err(`${at}.file`, "パスが必要");
      if (s.rev !== undefined && !isStr(s.rev)) return err(`${at}.rev`, "git のリビジョンが必要");
      if (readSource(s) === null) {
        return err(`${at}.file`, s.rev === undefined
          ? `${s.file} が無い。実行するディレクトリからのパスか確かめる`
          : `${s.rev} に ${s.file} が無い。実行するディレクトリからのパスか、リビジョンが正しいか確かめる`);
      }
      if (!isLine(s.from) || !isLine(s.to) || s.from > s.to) return err(at, "from と to は 1 以上の整数で from <= to が必要");
    }
    const { from, to } = rangeOf(s);
    const lineCount = readSource(s).length;
    if (to > lineCount) err(`${at}.to`, `${sourceLabel(s)} は ${lineCount} 行しかない`);
    if (s.notes === undefined) return;
    if (!Array.isArray(s.notes)) return err(`${at}.notes`, "配列が必要");
    s.notes.forEach((n, j) => {
      const nat = `${at}.notes[${j}]`;
      if (!isLine(n.line) || n.line < from || n.line > to) err(`${nat}.line`, `${from}〜${to} の行番号が必要`);
      if (!PLACES.includes(n.place)) err(`${nat}.place`, `${PLACES.join(" か ")} が必要`);
      if (!isStr(n.text)) err(`${nat}.text`, "コメント記号を含めた注釈の文字列が必要");
      else if (n.text.includes("\n")) err(`${nat}.text`, "改行を含められない。複数行にするなら注釈を分ける");
    });
  });

  if (bodyHtml !== null) {
    // JSの文字列連結の途中（data-code="' + id + '"）は値が書かれていないので検査しない
    for (const m of bodyHtml.matchAll(/data-code\s*=\s*["']([^"'`\s<>]+)["']/g)) {
      if (!ids.has(m[1])) err("body", `data-code="${m[1]}" に対応する snippets の id が無い`);
    }
    const ext = bodyHtml.match(EXTERNAL_REF);
    if (ext) err("body", `外部を読み込む記述（${ext[0]}）は使えない`);
  }
  return errors;
}

// デモのJSが文字列連結でリンクを作る場合も拾えるよう、data-code属性に限らず引用符で囲まれたidを参照とみなす
function unusedSnippets(spec, bodyHtml) {
  const quoted = new Set([...bodyHtml.matchAll(/["'`]([^"'`\s<>]+)["'`]/g)].map((m) => m[1]));
  return spec.snippets.filter((s) => !quoted.has(s.id)).map((s) => s.id);
}

// ---- コード ----

const sourceKey = (s) => (s.code !== undefined ? `code:${s.id}` : `${s.rev ?? ""}:${s.file}`);
const sourceLabel = (s) => (s.rev === undefined ? s.file : `${s.rev}:${s.file}`);
// 提案コードは全行を表示し、注釈の行番号は code の1行目を1と数える。
const rangeOf = (s) => (s.code !== undefined ? { from: 1, to: readSource(s).length } : { from: s.from, to: s.to });

// 読めなければ null を返す。rev のパスを実行するディレクトリからの相対で解決するため、git show には ./ を付ける。
function loadText(s) {
  if (s.code !== undefined) return s.code;
  if (s.rev === undefined) return existsSync(s.file) ? readFileSync(s.file, "utf8") : null;
  try {
    return execFileSync("git", ["show", `${s.rev}:./${s.file}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

const sourceCache = new Map();
function readSource(s) {
  const key = sourceKey(s);
  if (!sourceCache.has(key)) {
    const text = loadText(s);
    sourceCache.set(key, text === null ? null : text.replace(/\n$/, "").split("\n"));
  }
  return sourceCache.get(key);
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function tokensHtml(tokens) {
  return tokens.map((t) => {
    const style = t.color ? ` style="color:${t.color}${t.fontStyle & 1 ? ";font-style:italic" : ""}"` : "";
    return `<span${style}>${esc(t.content)}</span>`;
  }).join("");
}

const annotationHtml = (text) => `<span class="token-annotation">${esc(text)}</span>`;

// 範囲の途中から始まる文字列やコメントも正しく色分けするため、ファイル全体を色分けしてから行を切り出す。
function makeCodeRenderer(highlighter, warnings) {
  const loaded = new Set(highlighter.getLoadedLanguages());
  const tokenCache = new Map();
  const tokensOf = (s) => {
    const key = sourceKey(s);
    if (!tokenCache.has(key)) {
      const lang = s.code !== undefined ? s.lang : LANG_BY_EXT[extname(s.file).toLowerCase()];
      if (loaded.has(lang)) {
        tokenCache.set(key, highlighter.codeToTokens(readSource(s).join("\n"), { lang, theme: THEME }).tokens);
      } else {
        warnings.push(`${s.code !== undefined ? `snippets "${s.id}"` : sourceLabel(s)}: 色分けできない言語なので、色なしで表示する`);
        tokenCache.set(key, readSource(s).map((line) => [{ content: line }]));
      }
    }
    return tokenCache.get(key);
  };

  return (s) => {
    const tokens = tokensOf(s);
    const { from, to } = rangeOf(s);
    const lines = [];
    for (let no = from; no <= to; no++) {
      const notes = (s.notes ?? []).filter((n) => n.line === no);
      const indent = readSource(s)[no - 1].match(/^\s*/)[0];
      for (const n of notes.filter((n) => n.place === "before")) lines.push(esc(indent) + annotationHtml(n.text));
      let line = tokensHtml(tokens[no - 1] ?? []);
      for (const n of notes.filter((n) => n.place === "eol")) line += ` ${annotationHtml(n.text)}`;
      lines.push(line);
    }
    return lines.join("\n");
  };
}

// ---- ページ ----

const CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    color: #24292f;
    background: #fff;
    font: 16px/1.7 system-ui, sans-serif;
  }
  button { font: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid #0969da; outline-offset: 3px; }
  code { font: 15px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .layout[data-sidebar-open="true"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  main, .sidebar, .code-lines, .code-lines code { min-width: 0; }
  main { overflow-wrap: anywhere; }
  h1 { margin-top: 0; font-size: 28px; }
  .code-link {
    padding: 0;
    border: 0;
    color: #0969da;
    background: transparent;
    text-decoration: underline;
    text-align: left;
  }
  .sidebar {
    position: sticky;
    top: 24px;
    align-self: start;
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 48px);
    border: 1px solid #454545;
    border-radius: 8px;
    color: #d4d4d4;
    background: #1e1e1e;
    color-scheme: dark;
  }
  .sidebar[hidden] { display: none; }
  .sidebar-header {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 16px;
    padding: 16px;
    border-bottom: 1px solid #454545;
  }
  .sidebar-header h2 { min-width: 0; margin: 0; font-size: 16px; overflow-wrap: anywhere; }
  .sidebar-path { margin: 4px 0 0; color: #9d9d9d; font-size: 13px; overflow-wrap: anywhere; }
  .sidebar-path:empty { display: none; }
  .proposal-badge {
    display: inline-block;
    margin-bottom: 6px;
    padding: 1px 8px;
    border-radius: 999px;
    color: #1e1e1e;
    background: #e5c07b;
    font-size: 12px;
    font-weight: 600;
  }
  .proposal-badge[hidden] { display: none; }
  .close-sidebar { flex-shrink: 0; }
  .code-lines { min-height: 0; margin: 0; padding: 16px; overflow-y: auto; }
  .code-lines code { display: block; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  .token-annotation {
    color: #d4d4d4;
    background: rgba(255, 204, 0, 0.18);
    border-radius: 3px;
    padding: 0 2px;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
`;

const SCRIPT = `
  const layout = document.querySelector('.layout');
  const sidebar = document.querySelector('.sidebar');
  const codeTitle = document.querySelector('#code-title');
  const codePath = document.querySelector('#code-path');
  const codeBadge = document.querySelector('#code-badge');
  const codeLines = document.querySelector('.code-lines');
  const closeButton = document.querySelector('.close-sidebar');
  const codeLinks = () => document.querySelectorAll('.code-link');
  let opener;

  // デモのJSが後から描き直したリンクでも開けるよう、クリックは document で受ける
  document.addEventListener('click', (event) => {
    const link = event.target.closest('.code-link');
    if (!link) return;
    link.setAttribute('aria-controls', 'code-sidebar');
    const template = document.getElementById('code-' + link.dataset.code);
    codeLines.replaceChildren(template.content.querySelector('code').cloneNode(true));
    codeTitle.textContent = template.dataset.title;
    codePath.textContent = template.dataset.path;
    codeBadge.hidden = template.dataset.proposal !== 'true';
    layout.dataset.sidebarOpen = 'true';
    sidebar.hidden = false;
    codeLines.scrollTop = 0;
    for (const item of codeLinks()) item.setAttribute('aria-expanded', String(item === link));
    opener = link;
    closeButton.focus({ preventScroll: true });
  });

  closeButton.addEventListener('click', () => {
    layout.dataset.sidebarOpen = 'false';
    sidebar.hidden = true;
    for (const link of codeLinks()) link.setAttribute('aria-expanded', 'false');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
`;

function pageHtml(spec, bodyHtml, renderCode) {
  const templates = spec.snippets.map((s) => {
    const meta = s.code !== undefined ? `data-proposal="true" data-path=""` : `data-path="${esc(`${sourceLabel(s)}:${s.from}-${s.to}`)}"`;
    return `<template id="code-${esc(s.id)}" data-title="${esc(s.title)}" ${meta}><code>${renderCode(s)}</code></template>`;
  });
  return `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.title)}</title>
<style>${CSS}</style>
<div class="layout" data-sidebar-open="false">
<main>
<h1>${esc(spec.title)}</h1>
${bodyHtml}
</main>
<aside class="sidebar" id="code-sidebar" aria-labelledby="code-title" hidden>
  <header class="sidebar-header">
    <div><span class="proposal-badge" id="code-badge" hidden>提案（未実装）</span><h2 id="code-title"></h2><p class="sidebar-path" id="code-path"></p></div>
    <button class="close-sidebar" type="button">閉じる</button>
  </header>
  <pre class="code-lines"></pre>
</aside>
</div>
${templates.join("\n")}
<script>${SCRIPT}</script>
</html>
`;
}

// ---- main ----

const [specPath, outPath] = process.argv.slice(2);
if (!specPath || !outPath) {
  console.error("使い方: node render.mjs <explain.json> <out.html>");
  process.exit(2);
}

const spec = JSON.parse(readFileSync(specPath, "utf8"));
const bodyPath = typeof spec.body === "string" ? resolve(dirname(specPath), spec.body) : null;
const bodyHtml = bodyPath && existsSync(bodyPath) ? readFileSync(bodyPath, "utf8") : null;
const errors = validate(spec, bodyHtml);
if (bodyPath && bodyHtml === null) errors.push(`body: ${bodyPath} が無い`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const warnings = unusedSnippets(spec, bodyHtml).map((id) => `snippets "${id}" は本文から参照されていない`);
const renderCode = makeCodeRenderer(await createHighlighter(), warnings);
writeFileSync(outPath, pageHtml(spec, bodyHtml, renderCode));
for (const w of warnings) console.error(`警告: ${w}`);
console.log(`wrote ${outPath}`);
