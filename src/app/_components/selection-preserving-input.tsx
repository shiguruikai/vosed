'use client';

import { ComponentProps, FocusEvent, UIEvent, useEffect, useRef, useState } from 'react';

import { InputGroup, InputGroupInput } from '@/components/ui/input-group';

type SelectionPreservingInputProps = Omit<ComponentProps<typeof InputGroupInput>, 'value'> & {
  value: string;
};

// フォーカスが外れた時点の状態
type Snapshot = Readonly<{
  text: string;
  start: number;
  end: number;
  direction: HTMLInputElement['selectionDirection'];
  scrollLeft: number;
}>;

/**
 * フォーカスが外れても、カーソル位置や選択範囲を維持する入力欄
 *
 * ブラウザの標準の動作では、フォーカスが外れると選択範囲が表示されなくなり、Tabキーで戻ると全選択になる。
 * そのため、フォーカスが外れている間は選択範囲のハイライトを重ねて表示し、Tabキーで戻ったときに元の選択範囲を復元する。
 */
export function SelectionPreservingInput({
  value,
  onFocus,
  onBlur,
  onScroll,
  ...props
}: Readonly<SelectionPreservingInputProps>) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const isTabPressedRef = useRef(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') isTabPressedRef.current = e.type === 'keydown';
    };

    document.addEventListener('keydown', handleKey, true);
    document.addEventListener('keyup', handleKey, true);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      document.removeEventListener('keyup', handleKey, true);
    };
  }, []);

  const handleFocus = (e: FocusEvent<HTMLInputElement>) => {
    const input = e.currentTarget;

    // NOTE: クリックした場合に選択範囲を変更すると、クリックした位置にカーソルが移動しなくなるため、
    //       ブラウザが全選択するTabキーの場合のみ復元する。
    if (isTabPressedRef.current) {
      if (snapshot?.text === input.value) {
        input.setSelectionRange(snapshot.start, snapshot.end, snapshot.direction ?? undefined);
        input.scrollLeft = snapshot.scrollLeft;
      } else {
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }

    setSnapshot(null);
    onFocus?.(e);
  };

  const handleBlur = (e: FocusEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;

    // NOTE: この時点でinput.scrollLeftは0に戻っているため、直前のscrollイベントで記録した値を使用する。
    setSnapshot({ text: input.value, start, end, direction: input.selectionDirection, scrollLeft });

    if (start !== end) {
      // 選択範囲が見えるように、スクロール位置を復元する。
      requestAnimationFrame(() => {
        input.scrollLeft = scrollLeft;
      });
    }

    onBlur?.(e);
  };

  const handleScroll = (e: UIEvent<HTMLInputElement>) => {
    setScrollLeft(e.currentTarget.scrollLeft);
    onScroll?.(e);
  };

  // フォーカスが外れている間にテキストが変更された場合は、選択範囲がずれるため表示しない。
  const isHighlightVisible = !!snapshot && snapshot.start !== snapshot.end && snapshot.text === value;

  return (
    <InputGroup className='focus-within:z-10'>
      <InputGroupInput
        value={value}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onScroll={handleScroll}
        {...props}
      />
      {isHighlightVisible && (
        // 入力欄と同じ余白と文字サイズにして、文字の位置を合わせる。
        <div
          aria-hidden
          data-slot='selection-highlight'
          className='pointer-events-none absolute inset-x-2.5 inset-y-0 flex items-center overflow-hidden text-base whitespace-pre text-transparent select-none md:text-sm'
        >
          <div style={{ transform: `translateX(${-scrollLeft}px)` }}>
            {value.slice(0, snapshot.start)}
            <span className='bg-foreground/20'>{value.slice(snapshot.start, snapshot.end)}</span>
          </div>
        </div>
      )}
    </InputGroup>
  );
}
