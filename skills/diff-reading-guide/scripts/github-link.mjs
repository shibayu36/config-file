// 資料に載せたファイルを、GitHub で該当の行の位置に開くURLを作る。
import { execFileSync } from "node:child_process";

function git(...args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

// PR か git remote のURLから、GitHub のリポジトリのURLを取り出す。GitHub でなければ null を返す。
export function githubRepoUrl(url) {
  const m = url.match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/);
  return m && `https://github.com/${m[1]}/${m[2]}`;
}

// 開いた時に見せる行の範囲を [始まり, 終わり] で返す。無ければ null を返す。
// no は、開くファイルの行番号の入った項目（"oldNo" か "newNo"）。
// 最初に変わったひとかたまりの行を選ぶ。そのかたまりが開くファイルに無ければ、すぐ隣の行を選ぶ。
export function focusLines(rows, no) {
  const list = rows.filter((r) => r.type !== "note");
  const isChanged = (r) => r.type === "add" || r.type === "del" || r.tone !== undefined;
  const start = Math.max(list.findIndex(isChanged), 0);
  let end = start;
  while (end < list.length && isChanged(list[end])) end++;
  const numbered = (rs) => rs.map((r) => r[no]).filter((n) => n !== undefined);

  const group = numbered(list.slice(start, end));
  if (group.length > 0) {
    let k = 0;
    while (group[k + 1] === group[k] + 1) k++;
    return [group[0], group[k]];
  }
  const near = numbered(list.slice(end))[0] ?? numbered(list.slice(0, start)).at(-1);
  return near === undefined ? null : [near, near];
}

// Markdown などは描画後の表示だと行を指せないので、plain=1 でソースの表示にする。
export function blobUrl(repoUrl, commit, file, lines) {
  const path = file.split("/").map(encodeURIComponent).join("/");
  const anchor = !lines ? "" : lines[0] === lines[1] ? `#L${lines[0]}` : `#L${lines[0]}-L${lines[1]}`;
  return `${repoUrl}/blob/${commit}/${path}?plain=1${anchor}`;
}

// (ref, file, lines) からURLを返す関数を作る。リンクにできない時、その関数は null を返す。
// PR が無い時は、push していない commit だと開けないので、origin にある commit だけをリンクにする。
export function makeGithubLinker(prUrl) {
  const fromPr = prUrl ? githubRepoUrl(prUrl) : null;
  const repoUrl = fromPr ?? githubRepoUrl(git("remote", "get-url", "origin"));
  const commits = new Map();
  const commitOf = (ref) => {
    if (!commits.has(ref)) {
      const commit = git("rev-parse", "--verify", `${ref}^{commit}`);
      const pushed = fromPr || (commit && git("for-each-ref", "--count=1", "--contains", commit, "refs/remotes/origin"));
      commits.set(ref, pushed ? commit : "");
    }
    return commits.get(ref);
  };
  return (ref, file, lines) => (repoUrl && commitOf(ref) ? blobUrl(repoUrl, commitOf(ref), file, lines) : null);
}
