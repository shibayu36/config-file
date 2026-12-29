// コードを行ごとの色分けの列にする。
// JSX のタグの間の文字は、空白が画面の表示に関わるので、ほかのコードと区別できるよう jsxText を付ける。
import { THEME } from "../vendor/highlight.mjs";

const JSX_LANGS = new Set(["tsx", "javascript"]);

// scopes は外側から内側の順に並ぶ。タグの間より内側に、タグや {} の中身が無ければ、タグの間の文字とみなす。
function isJsxText(scopes) {
  const last = (re) => scopes.findLastIndex((s) => re.test(s.scopeName));
  const children = last(/^meta\.jsx\.children\b/);
  return children >= 0 && children > last(/^(meta\.tag|meta\.embedded\.expression|punctuation\.section\.embedded)\b/);
}

export function tokenizeLines(highlighter, code, lang) {
  if (!JSX_LANGS.has(lang)) return highlighter.codeToTokens(code, { lang, theme: THEME }).tokens;
  const { tokens } = highlighter.codeToTokens(code, { lang, theme: THEME, includeExplanation: "scopeName" });
  return tokens.map((line) => line.flatMap(({ explanation, ...t }) => (explanation ?? []).length === 0 ? [t]
    : explanation.map((e) => ({ ...t, content: e.content, ...(isJsxText(e.scopes) ? { jsxText: true } : {}) }))));
}
