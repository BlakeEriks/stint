'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TriggerChevron, triggerClass } from './field';
import { Swatch } from './swatch';
import type { Client, SubClient } from '@/lib/client/api';
import { Check, Plus } from 'lucide-react';

/** "No client" is a real choice, not an absent one, so it needs a value. */
const NONE = '__none__';

/* `pl-2`, not the primitive's `pl-8`: that gutter exists for the radio dot,
   which is suppressed here. A dot the size of the swatch, eight pixels from
   it, reads as a second swatch rather than as "this one is selected". */
const ROW = 'gap-2 pl-2 [&>span:first-child]:hidden';

/** The selected mark, where a swatch cannot be mistaken for it. */
function Tick({ on }: { on: boolean }) {
  return on ? (
    <Check aria-hidden className="size-3.5 flex-none text-muted" />
  ) : null;
}

/**
 * Client assignment.
 *
 * A menu rather than a `Select`: a client row carries its color swatch, and
 * `project-dialog` hangs a create action off the bottom — neither of which
 * Radix's Select hosts. The color belongs to the client, so this is the one
 * control where the swatch is the subject rather than an inherited mark.
 *
 * Given `subClientId`, it also places a project: each client's active
 * sub-clients sit indented beneath it, and choosing one answers with both
 * ids. Without it the list is clients only, as an invoice's Client field
 * needs: a sub-client is never invoiced.
 *
 * Radix supplies arrow-key navigation, typeahead, focus return to the trigger
 * on close, and `aria-checked` from the radio group.
 */
export function ClientPicker({
  clients,
  value,
  subClientId,
  onChange,
  onAdd,
  placeholder = 'No client — internal work',
  id,
  disabled,
  autoFocus,
}: {
  clients: Client[];
  value: string | null;
  /** The chosen client's sub-client, or null for directly under it. Given,
   *  null included, the menu lists sub-clients too. */
  subClientId?: string | null;
  onChange: (id: string | null, subClientId: string | null) => void;
  /** Given, the menu grows a `+ Add a client…` item below a separator. */
  onAdd?: () => void;
  /** What the trigger reads when nothing is chosen. */
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  /** Focused on mount: the first thing a screen needs chosen. */
  autoFocus?: boolean;
}) {
  const selected = value ? clients.find((c) => c.id === value) : undefined;
  /* From every sub-client, archived too: a project keeps naming the one it
     sits under, though the menu no longer offers it. */
  const under = selected?.subClients.find((s) => s.id === subClientId);
  const pick = (v: string) => {
    if (v === NONE) return onChange(null, null);
    const sub = clients.flatMap((c) => c.subClients).find((s) => s.id === v);
    onChange(sub ? sub.clientId : v, sub ? sub.id : null);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        id={id}
        disabled={disabled}
        autoFocus={autoFocus}
        className={triggerClass}
      >
        {selected ? (
          <Row client={selected} subClient={under} />
        ) : (
          <span className="truncate text-subtle">{placeholder}</span>
        )}
        <TriggerChevron />
      </DropdownMenuTrigger>

      {/* The menu is the field's own width: it drops out of a full-width
          control, so a narrower list reads as a different thing. */}
      <DropdownMenuContent
        align="start"
        className="max-h-72 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        <DropdownMenuRadioGroup
          value={subClientId ?? value ?? NONE}
          onValueChange={pick}
        >
          <DropdownMenuRadioItem value={NONE} className={ROW}>
            <span className="flex-1 text-subtle">{placeholder}</span>
            <Tick on={value === null} />
          </DropdownMenuRadioItem>

          {clients.flatMap((c) => [
            <DropdownMenuRadioItem key={c.id} value={c.id} className={ROW}>
              <Row client={c} />
              <Tick on={value === c.id && !subClientId} />
            </DropdownMenuRadioItem>,
            ...(subClientId === undefined
              ? []
              : c.subClients
                  .filter((s) => s.archivedAt == null)
                  .map((s) => (
                    <DropdownMenuRadioItem
                      key={s.id}
                      value={s.id}
                      className={`${ROW} pl-6`}
                    >
                      <Swatch color={s.color ?? c.color} />
                      <span className="min-w-0 flex-1 truncate">{s.name}</span>
                      <Tick on={subClientId === s.id} />
                    </DropdownMenuRadioItem>
                  ))),
          ])}
        </DropdownMenuRadioGroup>

        {onAdd ? (
          <>
            {/* Below the separator so it does not sit between real choices —
                and present even with no clients at all, which is the case that
                made a first project impossible to attach to anything. */}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onAdd}>
              <Plus aria-hidden className="size-3.5" strokeWidth={2.25} />
              Add a client…
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One client, in a menu row or as the trigger's current value, where a
    project under a sub-client reads "sub-client · client". */
function Row({ client, subClient }: { client: Client; subClient?: SubClient }) {
  return (
    <>
      <Swatch color={subClient?.color ?? client.color} />
      <span className="min-w-0 flex-1 truncate">
        {subClient ? (
          <>
            {subClient.name}{' '}
            <span className="type-support text-subtle">· {client.name}</span>
          </>
        ) : (
          client.name
        )}
      </span>
    </>
  );
}
