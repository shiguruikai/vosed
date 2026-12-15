/**
 * Irodori-TTS v5のスコープタグ（`<soft>…</soft>`のように範囲を囲むタグ）
 *
 * @see https://github.com/Aratako/Irodori-TTS/blob/main/docs/inference.md#scoped-tags
 */
export const SCOPED_TAGS = [
  { name: 'soft', description: 'やわらかく静かな声' },
  { name: 'whisper', description: 'ささやき声' },
  { name: 'slow', description: 'ゆっくり' },
  { name: 'fast', description: '速く' },
  { name: 'forceful', description: '力強く、大きな声' },
  { name: 'emphasis', description: '語句を強調' },
  { name: 'stress', description: '単語に強いアクセント' },
] as const;

export type ScopedTagName = typeof SCOPED_TAGS[number]['name'];

export type TextRange = Readonly<{ start: number; end: number }>;

const FREE_FORM_TAG = String.raw`\[[^\[\]]*\]`;
const SCOPED_TAG = `<(/?)(${SCOPED_TAGS.map((tag) => tag.name).join('|')})>`;

/**
 * タグとして扱われる文字列の正規表現
 *
 * `[sharp gasp]` のような自由記述タグも含む。自由記述タグの内側にある `<soft>` などはタグとして扱われない。
 */
export const TAG_PATTERN_SOURCE = `${FREE_FORM_TAG}|${SCOPED_TAG}`;

// タグの綴り間違いや全角文字での入力を検出するための正規表現
const TAG_LIKE_PATTERN_SOURCE = String.raw`${FREE_FORM_TAG}|[<＜][/／]?\s*[a-zA-Z]+\s*[>＞]`;

// 同名のスコープを区別するため、開始タグごとにオブジェクトを作成して参照で比較する。
type Scope = Readonly<{ name: ScopedTagName }>;

// スコープタグで区切られたテキスト。scopesは外側から順に並ぶ。
type Segment = { text: string; start: number; scopes: Scope[] };

const parse = (text: string) => {
  const segments: Segment[] = [];
  const strayNames: ScopedTagName[] = [];
  const unclosedNames: ScopedTagName[] = [];
  const openScopes: Scope[] = [];
  let position = 0;

  const pushSegment = (end: number) => {
    if (position < end) {
      segments.push({ text: text.slice(position, end), start: position, scopes: [...openScopes] });
    }
  };

  for (const match of text.matchAll(new RegExp(TAG_PATTERN_SOURCE, 'g'))) {
    const name = match[2] as ScopedTagName | undefined;
    if (!name) continue; // 自由記述タグは通常のテキストと同じ扱いにする。

    pushSegment(match.index);
    position = match.index + match[0].length;

    if (!match[1]) {
      openScopes.push({ name });
      continue;
    }

    // Irodori-TTS-Serverと同様に、同名の最も内側のスコープと、その内側で開いたままのスコープを閉じる。
    const index = openScopes.findLastIndex((scope) => scope.name === name);
    if (index === -1) {
      strayNames.push(name);
    } else {
      const [, ...inner] = openScopes.splice(index);
      unclosedNames.push(...inner.map((scope) => scope.name));
    }
  }

  pushSegment(text.length);
  unclosedNames.push(...openScopes.map((scope) => scope.name));

  return { segments, strayNames, unclosedNames };
};

const getCommonDepth = (a: Scope[], b: Scope[]): number => {
  const index = a.findIndex((scope, i) => scope !== b[i]);
  return index === -1 ? a.length : index;
};

/**
 * テキストを解析し、範囲の境界で分割したセグメントと、範囲内のセグメントを取得する。
 *
 * 範囲が空の場合は、テキスト全体を対象にする。
 */
const parseWithRange = (text: string, range: TextRange) => {
  let { start, end } = range.start === range.end ? { start: 0, end: text.length } : range;

  // 自由記述タグの途中で分割しないように範囲を広げる。
  for (const match of text.matchAll(new RegExp(FREE_FORM_TAG, 'g'))) {
    const matchEnd = match.index + match[0].length;
    if (match.index < start && start < matchEnd) start = match.index;
    if (match.index < end && end < matchEnd) end = matchEnd;
  }

  const segments = parse(text).segments.flatMap((segment) => {
    const offsets = [0, start - segment.start, end - segment.start, segment.text.length]
      .map((offset) => Math.min(Math.max(offset, 0), segment.text.length));

    return [0, 1, 2]
      .filter((i) => offsets[i] < offsets[i + 1])
      .map((i): Segment => ({
        text: segment.text.slice(offsets[i], offsets[i + 1]),
        start: segment.start + offsets[i],
        scopes: segment.scopes,
      }));
  });

  const targets = segments.filter((s) => start <= s.start && s.start + s.text.length <= end);

  return { segments, targets };
};

const isTagActive = (targets: Segment[], name: ScopedTagName): boolean => {
  // 発話されない自由記述タグや空白は、スコープの外側にあっても無視する。
  const spoken = targets.filter((s) => s.text.replace(new RegExp(FREE_FORM_TAG, 'g'), '').trim());
  const segments = spoken.length ? spoken : targets;
  return segments.length > 0 && segments.every((s) => s.scopes.some((scope) => scope.name === name));
};

/**
 * 範囲全体に適用されているスコープタグの名前を取得する。
 *
 * @param range 空の場合は、テキスト全体を対象にする。
 */
export function getActiveScopedTags(text: string, range: TextRange): ScopedTagName[] {
  const { targets } = parseWithRange(text, range);
  return SCOPED_TAGS.map((tag) => tag.name).filter((name) => isTagActive(targets, name));
}

/**
 * 範囲にスコープタグを付ける。既に範囲全体に適用されている場合は、範囲からスコープタグを外す。
 *
 * 範囲が他のスコープの境界をまたぐ場合も、正しい入れ子になるようにタグを分割する。
 *
 * @param range 空の場合は、テキスト全体を対象にする。
 * @returns 変更後のテキストと、変更後のテキストにおける範囲
 */
export function toggleScopedTag(
  text: string,
  name: ScopedTagName,
  range: TextRange,
): { text: string; range: TextRange } {
  const { segments, targets } = parseWithRange(text, range);
  if (!targets.length) return { text, range };

  const isActive = isTagActive(targets, name);

  for (const target of targets) {
    target.scopes = target.scopes.filter((scope) => scope.name !== name);
  }

  if (!isActive) {
    // 範囲全体を囲んでいる既存のスコープのすぐ内側に追加する。
    const depth = Math.min(...targets.map((t) => getCommonDepth(targets[0].scopes, t.scopes)));
    const scope: Scope = { name };
    for (const target of targets) {
      target.scopes = target.scopes.toSpliced(depth, 0, scope);
    }
  }

  let result = '';
  let start = 0;
  let end = 0;
  let openScopes: Scope[] = [];

  const switchScopes = (scopes: Scope[]) => {
    const depth = getCommonDepth(openScopes, scopes);
    result += openScopes.slice(depth).reverse().map((scope) => `</${scope.name}>`).join('');
    result += scopes.slice(depth).map((scope) => `<${scope.name}>`).join('');
    openScopes = scopes;
  };

  for (const segment of segments) {
    switchScopes(segment.scopes);
    if (segment === targets[0]) start = result.length;
    result += segment.text;
    if (segment === targets.at(-1)) end = result.length;
  }
  switchScopes([]);

  // 範囲が空だった場合は、空のまま（カーソル位置のみ）にする。
  return { text: result, range: { start: range.start === range.end ? end : start, end } };
}

/**
 * スコープタグを取り除いたテキストを取得する。
 */
export function removeScopedTags(text: string): string {
  return parse(text).segments.map((segment) => segment.text).join('');
}

/**
 * タグの閉じ忘れや綴り間違いなどを検出し、問題点を説明するメッセージを取得する。
 */
export function findTagIssues(text: string): string[] {
  const { strayNames, unclosedNames } = parse(text);

  const unknownTags = [...text.matchAll(new RegExp(TAG_LIKE_PATTERN_SOURCE, 'g'))]
    .map((match) => match[0])
    .filter((tag) => !new RegExp(`^(?:${TAG_PATTERN_SOURCE})$`).test(tag));

  return [
    ...unclosedNames.map((name) => `<${name}> の終了タグ </${name}> がありません。`),
    ...strayNames.map((name) => `</${name}> に対応する開始タグ <${name}> がありません。`),
    ...unknownTags.map((tag) => `${tag} はタグとして認識されません。`),
  ];
}
