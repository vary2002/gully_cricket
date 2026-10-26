/**
 * Where to send someone so they can find our confirmation email.
 *
 * Phones open the mail app (Apple Mail on iOS, the default email app on Android);
 * computers open Outlook on the web, or Gmail for Gmail addresses.
 */
export function inboxLink(email: string): { href: string; newTab: boolean } {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac, so tell them apart by touch support.
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return { href: "message://", newTab: false };
  if (/Android/.test(ua)) {
    return {
      href: "intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.APP_EMAIL;end",
      newTab: false,
    };
  }
  if (/Mobi/.test(ua)) return { href: "mailto:", newTab: false };

  const domain = email.split("@")[1]?.toLowerCase();
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return { href: "https://mail.google.com/mail/u/0/#inbox", newTab: true };
  }
  return { href: "https://outlook.office.com/mail/", newTab: true };
}
