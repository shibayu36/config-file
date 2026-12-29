# HTMLで書く

本文（`<main>` の中身）だけを書き、`../scripts/build.mjs` で、外部を何も読み込まない1つのHTMLにする。見た目・図の配置・コードの色付けは `../assets/` のCSSとJSが決めるので、本文には中身だけを書く。

## 作り方

1. 本文をファイルに書く
2. 対象のリポジトリで `node <このskill>/scripts/build.mjs <本文> <出力するHTML>` を走らせる。書き間違いはエラーで止まるので、直して走らせ直す

できたHTMLの見た目は、ブラウザやスクリーンショットで確かめない。崩れは読み手が見つけて伝える。

### 後から直す

保存先にある最新のHTMLを取得して直し、そのまま `build.mjs` に渡して組み立て直す。`build.mjs` は組み立て済みのHTMLから `<main>` の中身を取り出し、コードを写し直す。

- 参照するcommitが変わったら、`data-rev` と `data-lines` と、色を付ける行を直す
- 実装が済んだら、提案のコード（`data-path`）を実際のコード（`data-src`）に置き換える

## 本文の形

見出しには、章へのリンクに使う一意の `id` を付ける。

```html
<h1 id="top">何を作るか</h1>
<p>何を作るかを1〜2行。目的とやらないことへのリンク</p>
<p><b>意思決定ポイントは3件とも未決。</b></p>
<h2 id="design">今の設計と変更後の設計</h2>
（今と変更後の図）
<h3 id="why">この分け方にした理由</h3>
<h2 id="decisions">意思決定ポイント</h2>
<h2 id="tests">テスト方針</h2>
```

「設計の要点」「今の設計」「変更後の設計」は、今と変更後の図1つにまとめる。設計の要点は、図の上の「今」「変更後」のボタンの中に書く。図の下に、矢印の番号・`↩` の意味と、コードを写したcommitを `note` で1行添える。

## 今と変更後の図

1つの文書に1つだけ置く。箱を押すと、横にその箱のコードが出る。

```html
<div data-state="now" data-now="H" data-after="N" data-rev="<commit>" data-root="<パスの共通部分>/">
  <div class="states">
    <button type="button" data-to-state="now"><b>今</b>今の形の何が課題か</button>
    <button type="button" data-to-state="after"><b>変更後</b>どうなって課題が解けるか</button>
  </div>
  <div class="stage"><div class="scroll"><div class="map">
    <div class="layer"><b>入口<small>handlers/</small></b>
      <button type="button" class="box" data-id="H" data-col="1" data-now="bad" data-after="change"><strong>createOrder</strong><span data-in="now">今の責務</span><span data-in="after">変更後の責務</span></button>
    </div>
    <div class="layer"><b>ビジネスロジック<small>services/</small></b>
      <button type="button" class="box" data-id="N" data-col="1" data-in="after" data-after="add"><strong>placeOrder</strong><span>責務</span></button>
    </div>
    <div class="layer"><b>データアクセス<small>repositories/</small></b>
      <button type="button" class="box" data-id="R" data-col="1" data-span="2"><strong>stockRepository</strong><span>責務</span></button>
    </div>
    <ol class="arrows">
      <li data-in="now" data-from="H" data-to="R" data-is="bad">① 渡す値</li>
      <li data-in="after" data-from="H" data-to="N" data-is="add">① 渡す値 ↩ 返り値</li>
      <li data-in="after" data-from="N" data-to="R" data-is="add">② 渡す値</li>
    </ol>
  </div></div></div>
  <script type="text/plain" data-for="H" data-in="now" data-src="handlers/createOrder.ts" data-lines="8-20" data-bad="12,15" data-lead="何を見ればよいか"></script>
  <script type="text/plain" data-for="H" data-in="after" data-path="handlers/createOrder.ts" data-add="1" data-lead="何を見ればよいか">
提案するコード
</script>
  <script type="text/plain" data-for="N" data-in="after" data-path="services/placeOrder.ts" data-lead="何を見ればよいか">
提案するコード
</script>
  <script type="text/plain" data-for="R" data-src="repositories/stockRepository.ts" data-lines="1-10" data-lead="何を見ればよいか"></script>
</div>
<p class="note">①〜② は呼ぶ順番。↩ は返り値。コードは main の <code>（commit）</code>。</p>
```

- 図全体の `data-now` と `data-after` は、それぞれの状態で最初にコードを出す箱の `data-id`
- `data-in` は、`now` か `after` の片方だけに出す物に付ける。無ければ両方に出る
- 今と変更後の両方に出る箱は、1つの要素で書く
- 呼ぶ順番が設計の要点になる時は、矢印に①②と番号を振る。それで足りなければ、図の後にsequence diagramもinline SVGで描く

### 箱

- 位置は、どの層に書くかと `data-col`（1から数える列）で決まる。横に広げる時は `data-span`。つながる箱どうしは、同じ列か隣の列に置く
- 箱の種類は、箱の `data-now` と `data-after` に書く。両方とも同じなら `data-is` に書く。種類を示すタグは自動で付く
  - `bad`: 解決したい課題（今）
  - `change`: 中身が変わる
  - `add`: 増える
  - `gone`: 消える
  - 書かない: 変わらない

### 矢印

座標は書かない。経路とラベルの位置は自動で決まる。種類は `data-is` に書く。`bad` は課題になっている呼び出し、`add` は増える呼び出し、`fail` は失敗の経路（点線）、書かなければそれ以外。変更後に消える呼び出しは、今の図だけに書く。

### 箱のコード

どの箱にも、出ている状態ごとのコードを付ける。`data-in` を省くと、今と変更後で同じコードが出る。

- 今あるコード: `data-src`（`data-root` からのパス）と `data-lines` を書き、中身は空にする。行は `build.mjs` が `data-rev` のcommitから写す
- まだ無いコード: `data-path` を書き、中身に提案のコードを書く。画面には「提案・未実装」と出る。行番号は1から始まる
- 色を付ける行は、画面に出る行番号をカンマ区切りで、`data-bad`（赤）と `data-add`（緑）に書く
- ファイルのパスは箱を押すとコードの上に出るので、箱の中には書かない

## 意思決定ポイント

```html
<h3 id="d-stock">1. 在庫の確認をどこに置くか<span class="todo">未決</span></h3>
<p>前提</p>
<div class="side">
  <div class="opt pick"><h4>おすすめ: <code>services/</code></h4>
    （図・コード片・値）
    <dl><dt>良い点</dt><dd>…</dd><dt>悪い点</dt><dd>…</dd><dt>破綻条件</dt><dd>…</dd></dl></div>
  <div class="opt"><h4><code>repositories/</code></h4>…</div>
</div>
```

案の並べ方は、決める事ごとに選ぶ。どの案も、最初から全部見えるようにする。ボタンやタブで案を切り替える形にはしない。

- 横並び（`side`）: 図や短い値のように、案どうしの同じ場所を見比べて違いが分かる時。3案まで
- 縦並び（`stack`）: コード片や文章に幅が要る時や、1案ずつ読めば違いが分かる時

決まったら、見出しの印を `<span class="done">決定: （決まった内容）</span>` に、案の見出しの「おすすめ」を「採用」に変える。採らなかった案は消さずに残す。

## 小さい図とコード片

- 案ごとの小さい図は、`<div class="scroll"><div class="map small">` の中に、今と変更後の図と同じ `layer`・`box`・`arrows` で書く。箱は `<div class="box">` にし、名前だけを書く。2列に収める
- 本文のコードは `<div class="codebox"><pre class="code">` に、差分は `<pre class="diff">` に書く。差分の行は、先頭の `+` と `-` で色が付く。`opt` の中では `codebox` で囲まない
- 層と箱で表せない図は、inline SVGで描く

## テスト方針

```html
<div class="tests">
  <section data-kind="add"><h3 id="t-new">足す: 新しい関数</h3>
    <p><code>テストのファイル</code></p>
    <ul><li>テストケース</li></ul>
    <p>mock: <code>依存</code></p></section>
</div>
```

`data-kind` は、足すテストが `add`、直すテストが `change`。消すテストには付けない。
