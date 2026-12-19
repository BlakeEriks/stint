import type { Reminder } from '@stint/core';

/** The limits and the off switch, as `docs/voice.md` asks of an email. */
const FOOTER =
  'We send one email for each period or invoice, never a second. Turn these off in Settings.';

/**
 * A reminder's text and HTML parts, linking into the app at `origin`.
 *
 * Table-based HTML with inline styles, and the dark palette written out, for
 * the reasons `supabase/templates/magic_link.html` gives: mail clients drop
 * `<style>` blocks and the app's tokens.
 */
export function reminderEmail(r: Reminder, origin: string) {
  const inbox = `${origin}/`;
  const settings = `${origin}/settings`;
  const text = `${r.body}\n\nOpen inbox: ${inbox}\n\n${FOOTER}\n${settings}\n`;
  const html = `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0A0B0E;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:420px;background:#181B1F;border:1px solid #2F333A;border-radius:12px;">
<tr><td style="padding:28px 28px 0 28px;"><img src="${origin}/email/mark.png" alt="|Stint|" height="20" style="display:block;height:20px;width:auto;border:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:19px;font-weight:600;letter-spacing:0.12em;color:#F9FAFD;"></td></tr>
<tr><td style="padding:22px 28px 0 28px;font-size:15px;line-height:1.5;color:#F9FAFD;">${escapeHtml(r.body)}</td></tr>
<tr><td style="padding:22px 28px 0 28px;">
<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" bgcolor="#52FC43" style="border-radius:8px;">
<a href="${inbox}" style="display:block;padding:14px 24px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;font-weight:600;letter-spacing:0.08em;color:#111316;text-decoration:none;">Open inbox</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:24px 28px 28px 28px;"><div style="border-top:1px solid #2F333A;padding-top:20px;font-size:13px;line-height:1.5;color:#8F96A4;">${FOOTER.replace('Settings', `<a href="${settings}" style="color:#8F96A4;">Settings</a>`)}</div></td></tr>
</table>
</td></tr>
</table>`;
  return { text, html };
}

/** A client's name is the user's text. */
function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
