'use client'

import { Checkbox } from 'radix-ui'
import { useState } from 'react'
import { Failure } from '@/components/board/Failure'
import { TitleField } from '@/components/board/TitleField'
import { useDeleteNoteItem, useUpdateNoteItem } from '@/lib/notes-mutations'
import type { NoteItemView } from '@/server/services/notes'

/**
 * Пункт списка дел. Отмечается прямо в шторке, не раскрывая заметку: отметить дело —
 * самое частое, что с ним делают. Отметка ловит щелчок всей строкой, а не одним
 * квадратиком. В правке текст пункта отдаётся под клик: там строку правят и удаляют, а
 * не отмечают, и двойной клик ради этого искать не хочется. Удаление показывается только
 * в правке: в списке крестик у каждой строки был бы шумом.
 */
function Item({ item, editing, day }: { item: NoteItemView; editing: boolean; day?: string }) {
  const [renaming, setRenaming] = useState(false)
  const update = useUpdateNoteItem(item.id)
  const remove = useDeleteNoteItem(item.id)
  const titleClass = `min-w-0 flex-1 text-[13px] leading-[1.45] wrap-break-word transition-colors ${
    item.done ? 'text-fog-dim line-through' : 'text-fog-muted'
  }`

  if (editing && renaming) {
    return (
      <li className="flex items-start">
        <TitleField
          initial={item.title}
          label="Текст пункта"
          onSubmit={(title) => update.mutate({ title })}
          onClose={() => setRenaming(false)}
          className="-mx-2 min-w-0 flex-1 rounded-xl bg-white/10 px-2 py-1.5 text-[13px] leading-[1.45] text-fog"
        />
      </li>
    )
  }

  return (
    <li>
      <div className="group/item flex items-start">
        <Checkbox.Root
          aria-label={editing ? item.title : undefined}
          checked={item.done}
          disabled={update.isPending}
          onCheckedChange={(next) => update.mutate({ done: next === true, day })}
          onClick={(event) => event.stopPropagation()}
          className={`flex items-start gap-2.5 rounded-xl px-2 py-1.5 text-left outline-none transition-colors hover:bg-white/5 focus-visible:bg-white/5 ${
            editing ? '-ml-2 shrink-0' : '-mx-2 min-w-0 flex-1'
          }`}
        >
          {/* Radix ставит `data-state` только на корень, а рисуется квадратик здесь */}
          <span className="tick mt-px shrink-0" data-state={item.done ? 'checked' : 'unchecked'}>
            <svg
              viewBox="0 0 24 24"
              width="11"
              height="11"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`transition-[opacity,transform] duration-300 ${
                item.done ? '' : 'scale-50 opacity-0'
              }`}
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
          {editing ? null : <span className={titleClass}>{item.title}</span>}
        </Checkbox.Root>

        {editing ? (
          <>
            <button
              type="button"
              aria-label={`Переименовать пункт «${item.title}»`}
              disabled={update.isPending}
              onClick={() => setRenaming(true)}
              className={`${titleClass} cursor-text rounded-lg px-0.5 py-1.5 text-left outline-none hover:bg-white/5 focus-visible:ring-1 focus-visible:ring-accent-line`}
            >
              {item.title}
            </button>
            <button
              type="button"
              aria-label={`Удалить пункт «${item.title}»`}
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              className="btn-quiet mt-1.5 px-1 text-[11px] leading-none opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
            >
              ✕
            </button>
          </>
        ) : null}
      </div>
      <Failure error={update.error ?? remove.error} className="pt-1" />
    </li>
  )
}

/** `day` — только у списка Focus: за какой день ставится отметка. */
export function NoteItems({
  items,
  editing,
  day,
}: {
  items: NoteItemView[]
  editing: boolean
  day?: string
}) {
  if (!items.length) return null

  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
        <Item key={item.id} item={item} editing={editing} day={day} />
      ))}
    </ul>
  )
}
