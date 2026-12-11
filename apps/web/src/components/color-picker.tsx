'use client';

import { projectColors } from '@stint/design-tokens';

/**
 * The eight generated project colors, not a free color input.
 *
 * They sit at a fixed L 0.70 / C 0.11 and exclude the accent's hue range, so
 * a chip can never out-bright or out-saturate the running timer. An arbitrary
 * color could, which is why this is a closed set.
 */
export function ColorPicker({
  value,
  onChange,
  label = 'Color',
  used = [],
}: {
  value: string | null;
  onChange: (color: string | null) => void;
  label?: string;
  /** Colors already taken nearby, such as a sub-client's siblings': faded,
   *  and still pickable, since two may share one. */
  used?: readonly (string | null)[];
}) {
  const taken = new Set(used.map((c) => c?.toUpperCase()));
  return (
    <fieldset>
      <legend className="type-label text-subtle">{label}</legend>

      <div className="mt-2 flex flex-wrap gap-2">
        <Swatch
          color={null}
          selected={value === null}
          onSelect={() => onChange(null)}
        />
        {projectColors.map((color) => (
          <Swatch
            key={color}
            color={color}
            selected={value?.toUpperCase() === color.toUpperCase()}
            used={taken.has(color.toUpperCase())}
            onSelect={() => onChange(color)}
          />
        ))}
      </div>
    </fieldset>
  );
}

function Swatch({
  color,
  selected,
  used,
  onSelect,
}: {
  color: string | null;
  selected: boolean;
  used?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={used ? `${color}, in use` : (color ?? 'No color')}
      /* Faded, not disabled: the color itself has to stay readable, so this
         is the one swatch state opacity says. */
      className={`size-7 rounded-md border transition-colors ${used ? 'opacity-35' : ''} ${
        selected
          ? 'border-edge-control ring-2 ring-edge-control'
          : 'border-edge-subtle hover:border-edge-default'
      }`}
      style={{ background: color ?? 'transparent' }}
    >
      {color === null ? (
        <span aria-hidden className="type-support text-subtle">
          —
        </span>
      ) : null}
    </button>
  );
}
