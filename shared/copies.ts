// Finds sources that repeat each other. Two pages with the same text are one piece of evidence, not two.
type Page = { ref: string; url?: string; sentences: readonly string[] };
const words = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const address = (url = '') => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/#.*$/, '').replace(/\/$/, '');

function sameText(a: string, b: string) {
  const [left, right] = [words(a), words(b)];
  // Independent pages often state one short fact in the same words, so only longer passages show copying.
  if (Math.min(left.length, right.length) < 12) return false;
  if (left.join(' ') === right.join(' ')) return true;
  if (Math.min(left.length, right.length) < 20) return false;
  const triples = (list: string[]) => new Set(list.slice(2).map((word, index) => list[index] + ' ' + list[index + 1] + ' ' + word));
  const [x, y] = [triples(left), triples(right)];
  const shared = [...x].filter((item) => y.has(item)).length;
  // A different number is a different observation, however similar the wording is.
  return shared / (x.size + y.size - shared) >= 0.8 && left.filter((word) => /\d/.test(word)).join() === right.filter((word) => /\d/.test(word)).join();
}

/** For each repeated source, the reference of the first source with the same address or text. */
export function copies(pages: readonly Page[]): Map<string, string> {
  const found = new Map<string, string>();
  pages.forEach((page, index) => {
    const first = pages.slice(0, index).find((other) => address(page.url) !== '' && address(page.url) === address(other.url) ||
      page.sentences.some((one) => other.sentences.some((two) => sameText(one, two))));
    if (first) found.set(page.ref, found.get(first.ref) ?? first.ref);
  });
  return found;
}
