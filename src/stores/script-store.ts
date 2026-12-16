import { CORE_SCHEMA, dump, loadAll, mergeTag } from 'js-yaml';
import { temporal } from 'zundo';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';

import { Line, LineSchema, Script, ScriptSchema, Word, WordSchema } from '@/lib/schemas';
import { compareJapaneseNumeric } from '@/lib/utils';

type ScriptState = Readonly<{
  filename: string;
  script: Readonly<{
    words: Readonly<Word>[];
    lineIds: string[];
    linesById: Readonly<Record<string, Readonly<Line>>>;
  }>;

  setFilename: (filename: string) => void;
  setScript: (script: Script) => void;
  /** @returns IDが重複していたため、新しいIDを割り当てた台詞の件数 */
  loadYaml: (content: string, filename?: string) => number;
  getYaml: () => string;
  getYamlWithoutId: () => string;
  getScript: () => Script;
  updateLineField: <K extends keyof Line>(id: string, field: K, value: Line[K]) => void;
  insertLine: (id?: string, line?: Line) => void;
  deleteLine: (id: string) => void;
  moveUpLine: (id: string) => void;
  moveDownLine: (id: string) => void;
  moveLine: (previousIndex: number, currentIndex: number) => void;
  resetAllLineIds: () => void;
  removeAllLineFiles: () => void;
  updateWordField: <K extends keyof Word>(id: string, field: K, value: Word[K]) => void;
  insertWord: (index?: number, word?: Word) => void;
  deleteWord: (id: string) => void;
  sortWords: () => void;
}>;

// 履歴の最大保存数
const PAST_LIMIT = 100;

// js-yaml v5のデフォルトスキーマではマージキー（<<）が無効なため、有効にする。
const YAML_LOAD_SCHEMA = CORE_SCHEMA.withTags(mergeTag);

const createEmptyLine = () => LineSchema.parse({});

const parseYaml = (content: string): unknown => {
  // load()は空の入力（コメントのみを含む）で例外をスローするため、loadAll()を使用する。
  const documents = loadAll(content, { schema: YAML_LOAD_SCHEMA });

  if (documents.length > 1) {
    throw new Error('Invalid Yaml: expected a single document, but found more');
  }

  return documents[0];
};

/**
 * IDが重複している場合、2つ目以降の台詞に新しいIDを割り当てる。
 * 音声ファイルも同じ場合は、別の台詞の音声が使われないように未生成の状態に戻す。
 */
const ensureUniqueLineIds = (lines: Line[]) => {
  // 元のIDごとの、使用済みの音声ファイル
  const usedFilesById = new Map<string, Set<string | null>>();
  let reassignedCount = 0;

  const uniqueLines = lines.map((line) => {
    const usedFiles = usedFilesById.get(line.id);
    if (!usedFiles) {
      usedFilesById.set(line.id, new Set([line.file]));
      return line;
    }

    const file = usedFiles.has(line.file) ? null : line.file;
    usedFiles.add(line.file);
    reassignedCount++;
    return { ...line, id: crypto.randomUUID(), file };
  });

  return { lines: uniqueLines, reassignedCount };
};

const convertToYaml = (state: ScriptState, { excludeId }: { excludeId: boolean }) => {
  const lines = state.script.lineIds.map((id) => state.script.linesById[id]);

  const cleanLines = lines.map(({ id, voice, text, speed, seed, file }) => {
    return {
      ...(excludeId ? {} : { id }),
      voice,
      text,
      // 無効な速度および1（デフォルト値）は除外
      ...(Number.isFinite(speed) && speed != 1 ? { speed } : {}),
      // 無効なシード値および負の値は除外
      ...(Number.isFinite(seed) && seed >= 0 ? { seed } : {}),
      // 空のパスは除外
      ...(file ? { file } : {}),
    };
  });

  const cleanWords = state.script.words.map(({ id, ...rest }) => rest);

  return dump(
    {
      words: cleanWords,
      lines: cleanLines,
    },
    {
      lineWidth: -1,
    },
  );
};

export const useScriptStore = create<ScriptState>()(
  temporal(immer((set, get) => ({
    filename: 'script.yaml',
    script: {
      words: [],
      lineIds: [],
      linesById: {},
    },

    setFilename: (filename) => set((state) => {
      state.filename = filename;
    }),

    setScript: (script) =>
      set((state) => {
        state.script.words = script.words;
        state.script.lineIds = script.lines.map((l) => l.id);
        state.script.linesById = Object.fromEntries(script.lines.map((l) => [l.id, l]));
      }),

    loadYaml: (content, filename) => {
      const loaded = parseYaml(content) as any;

      const parsed = ScriptSchema.safeParse({
        words: loaded?.words?.map(({ id, ...rest }: any) => rest),
        lines: loaded?.lines,
      });

      if (parsed.error) {
        const issue = parsed.error.issues[0];
        throw new Error(`Invalid Yaml: [${issue.path}] ${issue.message}`);
      }

      const { words } = parsed.data;
      const { lines, reassignedCount } = ensureUniqueLineIds(parsed.data.lines);

      set((state) => {
        // ファイルを開く操作を1回で元に戻せるように、ファイル名も同時に更新する。
        if (filename !== undefined) state.filename = filename;

        state.script.words = words;
        state.script.lineIds = lines.map((l) => l.id);
        state.script.linesById = Object.fromEntries(lines.map((l) => [l.id, l]));
      });

      return reassignedCount;
    },

    getYaml: () => {
      return convertToYaml(get(), { excludeId: false });
    },

    getYamlWithoutId: () => {
      return convertToYaml(get(), { excludeId: true });
    },

    getScript: () => {
      const state = get();
      return {
        words: state.script.words,
        lines: state.script.lineIds.map((id) => state.script.linesById[id]),
      };
    },

    updateLineField: (id, field, value) =>
      set((state) => {
        const line = state.script.linesById[id];
        line[field] = value;
      }),

    insertLine: (id, line) =>
      set((state) => {
        if (id === undefined) {
          line ??= createEmptyLine();
          state.script.lineIds.push(line.id);
          state.script.linesById[line.id] = line;
          return;
        }

        const index = state.script.lineIds.indexOf(id);
        if (index === -1) return;

        line ??= createEmptyLine();
        state.script.lineIds.splice(index + 1, 0, line.id);
        state.script.linesById[line.id] = line;
      }),

    deleteLine: (id) =>
      set((state) => {
        const index = state.script.lineIds.indexOf(id);
        if (index === -1) return;

        state.script.lineIds.splice(index, 1);
        delete state.script.linesById[id];
      }),

    moveUpLine: (id) =>
      set((state) => {
        const lineIds = state.script.lineIds;
        const index = lineIds.indexOf(id);
        if (index <= 0) return;

        [lineIds[index - 1], lineIds[index]] = [lineIds[index], lineIds[index - 1]];
      }),

    moveDownLine: (id) =>
      set((state) => {
        const lineIds = state.script.lineIds;
        const index = lineIds.indexOf(id);
        if (index === -1 || index >= lineIds.length - 1) return;

        [lineIds[index + 1], lineIds[index]] = [lineIds[index], lineIds[index + 1]];
      }),

    moveLine: (previousIndex, currentIndex) =>
      set((state) => {
        const lineIds = state.script.lineIds;
        const [item] = lineIds.splice(previousIndex, 1);
        lineIds.splice(currentIndex, 0, item);
      }),

    resetAllLineIds: () => set((state) => {
      state.script.lineIds = state.script.lineIds.map((id) => {
        const line = state.script.linesById[id];
        delete state.script.linesById[id];

        const newId = crypto.randomUUID();
        line.id = newId;
        state.script.linesById[newId] = line;
        return newId;
      });
    }),

    removeAllLineFiles: () => set((state) => {
      state.script.lineIds.forEach((id) => {
        state.script.linesById[id].file = null;
      });
    }),

    updateWordField: (id, field, value) =>
      set((state) => {
        const word = state.script.words.find((w) => w.id === id);
        if (word) {
          word[field] = value;
        }
      }),

    insertWord: (index, word) =>
      set((state) => {
        index ??= state.script.words.length - 1;
        state.script.words.splice(index + 1, 0, WordSchema.parse({ word: '', reading: '', ...word }));
      }),

    deleteWord: (id) =>
      set((state) => {
        const index = state.script.words.findIndex((w) => w.id === id);
        if (index === -1) return;
        state.script.words.splice(index, 1);
      }),

    sortWords: () =>
      set((state) => {
        state.script.words.sort((a, b) => compareJapaneseNumeric(a.word, b.word));
      }),
  })), {
    limit: PAST_LIMIT,
    // 台本とファイル名のどちらも更新されていない場合は、履歴を追加しない。
    // ⇒ 入力欄のフォーカスが外れただけで、履歴が増えたり、やり直しの履歴が消えたりするのを防ぐ。
    // NOTE: 台本は参照で比較するため、YAMLを読み込んだ場合は、内容が同じでも履歴を追加する。
    equality: (past, current) => past.script === current.script && past.filename === current.filename,
  }),
);
