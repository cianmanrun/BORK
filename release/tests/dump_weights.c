/*
 * dump_weights.c - write every weight ordinance.c decodes from a model file
 *
 * A test harness: it includes the runner's source and calls its loader, so
 * the bytes it writes are the weights the runner computes with. They come
 * out as float, in file order, in the byte order of the machine.
 *
 *	cc -std=c99 -O2 -o dump_weights dump_weights.c -lm
 *	./dump_weights model.ordw > weights.f32
 */

/* The runner's own main, under another name so this file can have one */
int ordinance_main(int argc, char **argv);

#define main ordinance_main
#include "../ordinance.c"
#undef main

#define ARG_COUNT 2

static void
put(const float *v, size_t n)
{
	if (fwrite(v, sizeof(*v), n, stdout) != n)
		die("cannot write the output");
}

static void
put_layer(const struct layer *l, const struct model *m)
{
	put(l->attn_norm, m->dim);
	put(l->wq, m->dim * m->dim);
	put(l->wk, m->dim * m->dim);
	put(l->wv, m->dim * m->dim);
	put(l->wo, m->dim * m->dim);
	put(l->ffn_norm, m->dim);
	put(l->w1, m->hidden_dim * m->dim);
	put(l->w2, m->dim * m->hidden_dim);
	put(l->w3, m->hidden_dim * m->dim);
}

int
main(int argc, char **argv)
{
	struct model m;
	size_t i;

	if (argc != ARG_COUNT)
		die("usage: dump_weights MODEL > WEIGHTS");
	(void)ordinance_main;
	model_load(&m, argv[ARG_MODEL]);
	put(m.tok_emb, m.vocab_size * m.dim);
	for (i = 0; i < m.n_layers; i++)
		put_layer(&m.layers[i], &m);
	put(m.final_norm, m.dim);
	model_free(&m);
	return EXIT_SUCCESS;
}
