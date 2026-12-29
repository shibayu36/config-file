#!/usr/bin/env node
// 設計の本文（<main> の中身）を、外部を何も読み込まない 1 つの HTML にする。
// 使い方: 対象のリポジトリで `node build.mjs <本文か組み立て済みのHTML> <出力するHTML>`
// 組み立て済みの HTML を渡すと、<main> の中身だけを取り出して組み立て直す。
// data-for と data-src を持つ script には、git の data-rev の commit から data-lines の行を写す。
// data-rev が script に無ければ、今と変更後の図のものを使う。data-src は、その図の data-root からのパス。
// 書き間違いがあれば、何も書き出さずに終了コード 1 で終わる。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [inPath, outPath] = process.argv.slice(2);
if (!inPath || !outPath) {
  console.error("使い方: node build.mjs <本文か組み立て済みのHTML> <出力するHTML>");
  process.exit(2);
}
const errors = [], warnings = [];
const asset = (name) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../assets", name), "utf8");

// 属性の値の中の > を、タグの終わりと間違えない
const ATTRS = String.raw`(?:[^>"]|"[^"]*")*`;
const openTags = (html, name = "[a-z][\\w:-]*") => html.match(new RegExp(`<${name}\\b${ATTRS}>`, "gi")) ?? [];
const attr = (tag, name) => tag?.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const SCRIPT = new RegExp(`(<script\\b${ATTRS}>)([\\s\\S]*?)(</script>)`, "gi");
const withoutScripts = (html) => html.replace(SCRIPT, "$1$3");

const input = readFileSync(inPath, "utf8");
const isBuilt = /^\s*<!doctype html>/i.test(input);
let body = (isBuilt ? input.match(/<main>\n?([\s\S]*)<\/main>/)?.[1] ?? "" : input).trim();
const figureTag = openTags(withoutScripts(body)).find((tag) => attr(tag, "data-state"));

// ---- コードを git から写す ----
const readLines = (rev, path) => {
  try {
    const text = execFileSync("git", ["show", `${rev}:${path}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    return text.replace(/\n$/, "").split("\n");
  } catch {
    return null;
  }
};
const codes = [];
body = body.replace(SCRIPT, (all, open, content, close) => {
  const id = attr(open, "data-for"), src = attr(open, "data-src");
  if (id === undefined) return all;
  const at = `コード ${id}（${src ?? attr(open, "data-path")}）`;
  const code = { open, at, first: 1, last: content.replace(/^\n|\n$/g, "").split("\n").length };
  codes.push(code);
  if (!src) return all;

  const rev = attr(open, "data-rev") ?? attr(figureTag, "data-rev");
  const range = attr(open, "data-lines")?.match(/^(\d+)-(\d+)$/);
  if (!rev || !range) {
    errors.push(`${at}: data-rev と data-lines="開始-終了" が必要`);
    return all;
  }
  [code.first, code.last] = [Number(range[1]), Number(range[2])];
  const path = (attr(figureTag, "data-root") ?? "") + src;
  const lines = readLines(rev, path);
  if (!lines) {
    errors.push(`${at}: ${rev} に ${path} が無い`);
    return all;
  }
  if (code.first < 1 || code.first > code.last || code.last > lines.length) {
    errors.push(`${at}: 行の範囲が正しくない（${lines.length} 行のファイル）`);
    return all;
  }
  const text = lines.slice(code.first - 1, code.last).join("\n");
  if (/<\/script|<!--/i.test(text)) {
    errors.push(`${at}: </script か <!-- を含む行は載せられない`);
    return all;
  }
  return `${open}\n${text}\n${close}`;
});

// ---- 書き間違いの検査 ----
const STATES = { now: "今", after: "変更後" };
const isShown = (tag, state) => [undefined, state].includes(attr(tag, "data-in"));
const isBox = (tag) => attr(tag, "class") === "box";
const columns = (box) => {
  const start = Number(attr(box, "data-col") ?? 1);
  return [start, start + Number(attr(box, "data-span") ?? 1) - 1];
};
const markup = withoutScripts(body);
const maps = markup.split(/(?=<div class="map[ "])/).slice(1);

for (const [i, map] of maps.entries()) {
  const at = `${i + 1} 番目の図`;
  const boxes = openTags(map).filter(isBox);
  const byId = new Map(boxes.map((box) => [attr(box, "data-id"), box]));
  if (byId.size !== boxes.length || byId.has(undefined)) errors.push(`${at}: 箱の data-id が無いか、重なっている`);
  if (boxes.length > 10) warnings.push(`${at}: 箱が ${boxes.length} 個ある。図を分けられないか確かめる`);

  for (const arrow of openTags(map, "li").filter((tag) => attr(tag, "data-from") !== undefined)) {
    for (const end of ["data-from", "data-to"]) {
      const id = attr(arrow, end), box = byId.get(id);
      if (!box) {
        errors.push(`${at}: 矢印の ${end}="${id}" の箱が無い`);
        continue;
      }
      for (const state in STATES) {
        if (isShown(arrow, state) && !isShown(box, state)) errors.push(`${at}: 矢印の ${end}="${id}" の箱は、${STATES[state]}の図に出ない。矢印に data-in が要る`);
      }
    }
  }

  for (const layer of map.split(/(?=<div class="layer")/).slice(1)) {
    const inLayer = openTags(layer).filter(isBox);
    for (const [j, a] of inLayer.entries()) for (const b of inLayer.slice(j + 1)) {
      const [aStart, aEnd] = columns(a), [bStart, bEnd] = columns(b);
      const together = Object.keys(STATES).some((state) => isShown(a, state) && isShown(b, state));
      if (together && aStart <= bEnd && bStart <= aEnd) errors.push(`${at}: 箱 ${attr(a, "data-id")} と ${attr(b, "data-id")} が、同じ層の同じ列にある`);
    }
  }
}

if (figureTag) {
  const boxes = openTags(maps[0] ?? "", "button").filter(isBox);
  for (const [state, name] of Object.entries(STATES)) {
    const shown = boxes.filter((box) => isShown(box, state)).map((box) => attr(box, "data-id"));
    if (!shown.includes(attr(figureTag, `data-${state}`))) errors.push(`図の data-${state} に、${name}の図に出る箱の data-id が必要`);
    for (const id of shown) {
      const hasCode = codes.some(({ open }) => attr(open, "data-for") === id && isShown(open, state));
      if (!hasCode) errors.push(`箱 ${id}: ${name}のコードが無い`);
    }
  }
}

for (const { open, at, first, last } of codes) for (const name of ["data-bad", "data-add"]) {
  const lines = (attr(open, name) ?? "").split(",").filter(Boolean);
  const isValid = (line) => /^\s*\d+\s*$/.test(line) && Number(line) >= first && Number(line) <= last;
  if (!lines.every(isValid)) errors.push(`${at}: ${name} は、${first}〜${last} の行番号をカンマ区切りで書く`);
}

for (const tag of openTags(markup, "h[1-3]")) if (!attr(tag, "id")) warnings.push(`id の無い見出しがある: ${tag}`);
const title = markup.match(new RegExp(`<h1\\b${ATTRS}>([\\s\\S]*?)</h1>`))?.[1].replace(/<[^>]+>/g, "").trim();
if (!title) errors.push("<h1> が無い");

const EXTERNAL_CSS = /@import|url\((?!\s*['"]?\s*(?:data:|#))/i;
const loadsExternal = (tag) => {
  if (EXTERNAL_CSS.test(attr(tag, "style") ?? "")) return true;
  if (/^<a\b/i.test(tag)) return false;
  const urls = tag.matchAll(/\s(?:src|srcset|poster|href|xlink:href)\s*=\s*["']?\s*([^\s"'>]*)/gi);
  return [...urls].some(([, url]) => !/^(?:data:|#)/i.test(url));
};
const styles = markup.match(/<style\b[\s\S]*?<\/style>/gi) ?? [];
for (const found of [...openTags(markup).filter(loadsExternal), ...styles.filter((css) => EXTERNAL_CSS.test(css))]) {
  errors.push(`外部を読み込む記述は使えない: ${found}`);
}

for (const warning of warnings) console.error(`警告: ${warning}`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
writeFileSync(outPath, `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
${asset("design.css")}</style>
</head>
<body>
<main>
${body}
</main>
<script>
${asset("design.js")}</script>
</body>
</html>
`);
console.log(`wrote ${outPath}`);
