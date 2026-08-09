/**
 * Shared keyboard guards.
 *
 * Single-letter shortcuts are only safe if they yield to the two things that
 * outrank them: a modifier combination the browser or OS owns, and a field the
 * user is typing into. Cmd+R must reload without also cycling the role map.
 */

export function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return /^(input|textarea|select)$/i.test(t.tagName);
}

/** True when a bare letter shortcut should be ignored. */
export function isShortcutBlocked(e: KeyboardEvent): boolean {
  return e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target);
}
