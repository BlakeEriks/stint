/** The a11y rules a story skips. Every other rule still fails the test. */
export const skipping = (...rules: string[]) => ({
  config: { rules: rules.map((id) => ({ id, enabled: false })) },
});

/* An open Radix menu or select hides the page behind it with `aria-hidden`
   while it traps focus, and axe reads the controls under it as focusable
   inside a hidden region. */
export const menuOpen = { a11y: skipping('aria-hidden-focus') };
