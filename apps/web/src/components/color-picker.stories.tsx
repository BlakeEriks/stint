import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { ColorPicker } from './color-picker';

/** A client or a sub-client has a color, from a closed set of eight or
    none. Selection is a ring, never a check. */
const meta = {
  title: 'Primitives/ColorPicker',
  component: ColorPicker,
  args: { value: null, onChange: () => {} },
  render: (args) => {
    const [value, setValue] = useState(args.value);
    return <ColorPicker {...args} value={value} onChange={setValue} />;
  },
} satisfies Meta<typeof ColorPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const None: Story = {};
export const Chosen: Story = { args: { value: '#6EA1E2' } };

/** Colors already in use nearby are faded and can still be picked. */
export const Used: Story = {
  args: { value: '#DA8188', used: ['#6EA1E2', '#42B59A', null] },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const used = page.getByRole('button', { name: '#42B59A, in use' });
    await expect(getComputedStyle(used).opacity).toBe('0.35');
    await expect(
      getComputedStyle(page.getByRole('button', { name: '#DA8188' })).opacity,
    ).toBe('1');
    await userEvent.click(used);
    await expect(used).toHaveAttribute('aria-pressed', 'true');
  },
};
