import { toString } from "mdast-util-to-string";

const wordsPerMinute = 200;
const chineseCharactersPerMinute = 300;
const linesPerMinute = 50;

/** @param {string} text */
export function getReadingStats(text) {
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const chineseCount = text.match(/[\u4E00-\u9FA5]/g)?.length || 0;
  const lineCount = text.split(/\r?\n/).length;
  const readingTime = wordCount / wordsPerMinute + chineseCount / chineseCharactersPerMinute + lineCount / linesPerMinute;
  return { totalCharCount: wordCount + chineseCount, readingTime: Math.ceil(readingTime) };
}

export function remarkReadingTime() {
  return function (tree, { data }) {
    Object.assign(data.astro.frontmatter, getReadingStats(toString(tree)));
  };
}
