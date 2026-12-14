/* Ask the model a fixed list of questions the way the page does, and count what the
   canon check finds: sentences found word for word in the canon, and sentences it wrote.

   usage: node questions.js ROOT [MODEL.ordw] [TOKENIZER] [OUT.json] [SEEDS]
   The steps are the page's: BM25 search, start on the first five words of the best
   sentence, 140 new tokens at temperature 0.7, top-p 0.9, penalty 1.1, seed 42.
   One sampled answer per question is a noisy count. With SEEDS = n every question is
   asked n times, with seeds 42 to 41 + n, and the counts add up over all of them. */
'use strict';
const fs = require('fs');
const path = require('path');
const O = require('../engine.js');

const QUESTIONS = [
  'What is privacy?', 'Why did Satoshi build Bitcoin?', 'How does proof-of-work stop double-spending?',
  'What is a cypherpunk?', 'Why do cypherpunks write code?', 'What is crypto anarchy?', 'What is digital cash?',
  'How does a remailer work?', 'What is hashcash?', 'Why is anonymity important?', 'What is a timestamp server?',
  'How do digital signatures work?', 'What is the double-spending problem?', 'Who are the cypherpunks?',
  'What is public key cryptography?', 'Why should I encrypt my email?', 'What is a digital pseudonym?',
  'How are new coins created?', 'What is b-money?', 'What is bit gold?', 'What is a smart contract?',
  'What is PGP?', 'Can governments stop cryptography?', 'What is the independence of cyberspace?',
];

const root = process.argv[2];
const read = (p) => new Uint8Array(fs.readFileSync(p));
const modelBytes = read(process.argv[3] || path.join(root, 'build', 'model.ordw'));
const model = new O.Model(modelBytes);
const tok = new O.Tokenizer(read(process.argv[4] || path.join(root, 'build', 'tokenizer.bin')));
const index = JSON.parse(fs.readFileSync(path.join(root, 'canon', 'index.json'), 'utf8'));
const canon = new O.Canon(index.map((d) => Object.assign({}, d, { name: d.file, text: fs.readFileSync(path.join(root, 'canon', d.file), 'utf8') })));

const FIRST_SEED = 42;
const SEEDS = Math.max(1, Math.floor(+process.argv[6] || 1));

(async () => {
  const rows = [];          // the answers of the first seed, the one the page starts with
  let quotes = 0, unverified = 0, quoteWords = 0, words = 0, led = 0;
  for (let s = 0; s < SEEDS; s++) {
    for (const q of QUESTIONS) {
      const hits = canon.search(q, 3);
      const lead = canon.lead(q, hits) || q;
      const ids = await O.generate(model, tok, lead, { steps: 140, temp: 0.7, topp: 0.9, rep: 1.1, seed: FIRST_SEED + s, yieldMs: 0 });
      const text = lead + tok.decode(ids);
      const row = { question: q, lead: lead === q ? null : lead, quotes: 0, unverified: 0, text };
      for (const p of canon.verify(text)) {
        const n = O.norm(p.text).split(' ').filter(Boolean).length;
        words += n;
        if (p.doc) { row.quotes++; quoteWords += n; } else if (n >= 6) row.unverified++;
      }
      quotes += row.quotes; unverified += row.unverified;
      if (s === 0) { led += lead !== q; rows.push(row); }
    }
  }
  const result = { model_sha256: O.sha256(modelBytes), questions: QUESTIONS.length, seeds: SEEDS, answers_scored: QUESTIONS.length * SEEDS,
    started_on_a_canon_sentence: led, canon_quote_sentences: quotes,
    unverified_sentences: unverified, quote_share_of_checked_sentences: +(quotes / (quotes + unverified)).toFixed(4),
    quote_share_of_words: +(quoteWords / words).toFixed(4), test: 'tests/questions.js' };
  console.log(JSON.stringify(result, null, 1));
  if (process.argv[5]) fs.writeFileSync(process.argv[5], JSON.stringify(Object.assign({}, result, { answers: rows }), null, 1) + '\n');
})();
