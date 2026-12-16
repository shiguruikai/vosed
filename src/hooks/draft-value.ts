'use client';

import { useState } from 'react';

/**
 * 入力中の値を保持する。
 *
 * 入力中の値は、フォーカスが外れたときなどに呼び出し側で確定すること。
 * 元に戻す操作などで確定済みの値が変わった場合は、入力中の値もその値に更新する。
 */
export function useDraftValue(committedValue: string) {
  const [prevCommittedValue, setPrevCommittedValue] = useState(committedValue);
  const [value, setValue] = useState(committedValue);

  if (committedValue !== prevCommittedValue) {
    setPrevCommittedValue(committedValue);
    setValue(committedValue);
  }

  return [value, setValue] as const;
}
