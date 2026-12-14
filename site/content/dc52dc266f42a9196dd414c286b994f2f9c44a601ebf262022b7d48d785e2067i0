/*
 * dump_logits.c - write the scores ordinance.c gives after reading a prompt
 *
 * A test harness: it includes the runner's source, feeds the model <eot> and
 * the prompt's tokens, and writes the score of every token that could come
 * next. The scores come out as float, in token order, in the byte order of
 * the machine. Another runner that keeps the arithmetic contract of SPEC.txt
 * section 6 gives the same bytes.
 *
 *	cc -std=c99 -O2 -ffp-contract=off -o dump_logits dump_logits.c -lm
 *	./dump_logits model.ordw tokenizer.ordt "Privacy is" > logits.f32
 */

/* The runner's own main, under another name so this file can have one */
int ordinance_main(int argc, char **argv);

#define main ordinance_main
#include "../ordinance.c"
#undef main

#define ARG_COUNT 4

/* Return <eot> and the tokens of @prompt; set *@len to their number */
static uint32_t *
sequence_of(const struct tokenizer *t, const char *prompt, size_t *len)
{
	uint32_t *seq = xcalloc(strlen(prompt) + 1, sizeof(*seq));

	seq[0] = t->eot;
	*len = tokenizer_encode(t, prompt, seq + 1) + 1;
	return seq;
}

/* Feed @seq to the model and write the scores it gives at the end */
static void
put_scores(struct model *m, const uint32_t *seq, size_t len)
{
	const float *logits = NULL;
	size_t pos;

	if (len > m->seq_len)
		die("the prompt is longer than the context");
	for (pos = 0; pos < len; pos++)
		logits = model_forward(m, seq[pos], pos);
	if (fwrite(logits, sizeof(*logits), m->vocab_size, stdout) !=
	    m->vocab_size)
		die("cannot write the output");
}

int
main(int argc, char **argv)
{
	struct tokenizer t;
	struct model m;
	uint32_t *seq;
	size_t len;

	if (argc != ARG_COUNT)
		die("usage: dump_logits MODEL TOKENIZER PROMPT > LOGITS");
	(void)ordinance_main;
	tokenizer_load(&t, argv[ARG_TOKENIZER]);
	model_load(&m, argv[ARG_MODEL]);
	if (m.vocab_size != t.vocab_size)
		die("the model and the tokenizer differ in vocabulary size");
	seq = sequence_of(&t, argv[ARG_PROMPT], &len);
	put_scores(&m, seq, len);
	free(seq);
	model_free(&m);
	tokenizer_free(&t);
	return EXIT_SUCCESS;
}
