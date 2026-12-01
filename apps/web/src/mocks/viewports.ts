import { setDockFolded } from '@/lib/client/dock-fold';

/* Each names a size in `.storybook/preview.tsx`'s viewport options. */
const viewport = (value: string) => ({ globals: { viewport: { value } } });
export const phone = viewport('phone');
export const tablet = viewport('tablet');
export const laptop = viewport('laptop');
export const desktop = viewport('desktop');
export const macbook = viewport('macbook');
export const macbook16 = viewport('macbook16');
export const wide = viewport('wide');
export const light = {
  globals: { viewport: { value: 'desktop' }, theme: 'light' },
};

/** A story's `beforeEach`: the dock folded, and open again after. */
export const foldDock = () => {
  setDockFolded(true);
  return () => setDockFolded(false);
};
