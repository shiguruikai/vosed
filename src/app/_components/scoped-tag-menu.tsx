'use client';

import { Tag } from 'lucide-react';
import { RefObject, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useKeyBind } from '@/hooks/key-bind';
import { getActiveScopedTags, removeScopedTags, SCOPED_TAGS, ScopedTagName, TextRange, toggleScopedTag } from '@/lib/speech-tags';

type ScopedTagMenuProps = {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  isInputFocused: boolean;
  onChange: (value: string) => void;
};

/**
 * 入力欄の選択範囲（未選択の場合はテキスト全体）に対して、スコープタグを付け外しするメニュー
 */
export function ScopedTagMenu({ inputRef, value, isInputFocused, onChange }: Readonly<ScopedTagMenuProps>) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<TextRange>({ start: 0, end: 0 });

  const disabled = !removeScopedTags(value).trim();
  const selectedText = value.slice(range.start, range.end);
  const activeTags = open ? getActiveScopedTags(value, range) : [];

  const openMenu = () => {
    const input = inputRef.current;
    setRange({ start: input?.selectionStart ?? 0, end: input?.selectionEnd ?? 0 });
    setOpen(true);
  };

  // 続けて編集できるように、入力欄にフォーカスを戻す。
  // NOTE: イベントの処理中は、メニューが項目にフォーカスを戻してしまうため、次のフレームで実行する。
  const focusInput = (selection: TextRange) => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(selection.start, selection.end);
    });
  };

  const handleToggle = (name: ScopedTagName) => {
    const result = toggleScopedTag(value, name, range);
    onChange(result.text);
    focusInput(result.range);
  };

  useKeyBind({
    keys: 'alt+t',
    disabled: disabled || !isInputFocused,
    action: openMenu,
  });

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen, { reason }) => {
        if (nextOpen) {
          openMenu();
          return;
        }
        setOpen(false);
        if (reason === 'escape-key') focusInput(range);
      }}
    >
      <DropdownMenuTrigger
        render={<Button variant='outline' title='タグを付ける・外す' disabled={disabled} />}
      >
        <Tag />
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-72' finalFocus={false}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className='truncate'>
            {selectedText ? `選択範囲「${selectedText}」に適用` : '台詞全体に適用'}
          </DropdownMenuLabel>
          {SCOPED_TAGS.map(({ name, description }) => (
            <DropdownMenuCheckboxItem
              key={name}
              label={name}
              checked={activeTags.includes(name)}
              closeOnClick
              onCheckedChange={() => handleToggle(name)}
            >
              <code className='w-22'>{`<${name}>`}</code>
              {description}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
