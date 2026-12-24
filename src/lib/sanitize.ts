import { filterXSS } from "xss";
import { z } from "zod";

// Validation is not sanitization (week 4 day 3, lesson 3.1).
// Zod checks the SHAPE: a string, 1 to 500 characters. "<script>alert(1)</script>Report" has a
// correct shape. Sanitization removes the DANGER: the HTML tags.
//
// DocuChat answers JSON, so a tag in a title does nothing in our API. But the title will be shown
// in HTML later (an admin page, an email, a report). We clean it once, at the input, and do not
// have to remember to escape it in each place that shows it. (The frontend must still escape:
// this is defense in depth, not the only defense.)

// In HTML, "<" starts a tag only before a letter, "/", "!" or "?". So "I <3 SQL" and "a < b" have no
// tag: they are normal text, and the clean-up must not change them.
const PLAIN_LESS_THAN = /<(?![a-z/!?])/gi;
const TAG_START = /<+(?=[a-z/!?])/gi; // "<+": with only the last "<" removed, "<<b>" becomes "<b>"
const PLACEHOLDER = "\uE000"; // a private-use character: the xss parser does not see a "<"

/**
 * Remove every HTML tag. The content of <script> and <style> goes too. All other text stays as it is.
 * The result never has a "<" that starts a tag, also not from a trick such as "<<b>script>".
 */
export function stripHtml(value: string): string {
  const withoutTags = filterXSS(value.replaceAll(PLACEHOLDER, "").replace(PLAIN_LESS_THAN, PLACEHOLDER), {
    whiteList: {}, // no tag is allowed
    stripIgnoreTag: true, // remove the tags that are not allowed (all of them)
    stripIgnoreTagBody: ["script", "style"], // and the text inside these two
    escapeHtml: (text) => text, // no "&gt;" in the database: the page that shows the text escapes it
  });
  return withoutTags.replaceAll(PLACEHOLDER, "<").replace(TAG_START, "").trim();
}

/**
 * A Zod string for short free TEXT that people will see: a name, a title.
 * The order: trim, remove the HTML, THEN check the length. "<b></b>" is empty after the clean-up,
 * so it fails "min 1" (400), and the database never gets an empty title.
 */
export function safeText(max: number, requiredMessage = "Required") {
  return z.string().transform(stripHtml).pipe(z.string().min(1, requiredMessage).max(max));
}
