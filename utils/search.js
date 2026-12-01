// Turns what a person typed into a MySQL FULLTEXT boolean query: every word must match,
// as a word prefix ("kop" finds "Kopargaon"). Words shorter than 3 letters and common stopwords
// are left out because InnoDB doesn't index them.
const MIN_WORD_LENGTH = 3;
const STOPWORDS = new Set(
  "about are com for from how that the this was what when where who will with und www".split(" "),
);
const MAX_WORDS = 6;

const toFulltextQuery = (search = "") => {
  const words = search
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_WORD_LENGTH && !STOPWORDS.has(word))
    .slice(0, MAX_WORDS);
  return words.length ? words.map((word) => `+${word}*`).join(" ") : null;
};

module.exports = { toFulltextQuery, MIN_WORD_LENGTH };
