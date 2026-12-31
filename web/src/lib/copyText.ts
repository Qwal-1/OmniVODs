/** Copies text, also in browsers and pages where the clipboard API is missing or refused. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    // The rest of the page can't be focused while a modal dialog is open.
    const host = document.querySelector('dialog[open]') ?? document.body;
    host.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}
