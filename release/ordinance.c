/*
 * Reference runner for the Ordinance language model
 *
 * Reads the model's weights (ORDW version 2) and its tokenizer (ORDT
 * version 1), both laid out in SPEC.txt, and continues a prompt.
 *
 *	cc -std=c99 -O2 -ffp-contract=off -o ordinance ordinance.c -lm
 *	./ordinance model.ordw tokenizer.ordt "Privacy is"
 *
 * Arithmetic (SPEC.txt section 6): vectors hold float. Every sum, product
 * and libm call runs in double and is rounded to float once, when it is
 * stored. No multiply is fused with an add, which is what the compiler flag
 * above is for. Runners that keep these rules agree token for token, short
 * of a last-bit difference between two math libraries.
 *
 * ISO C99 with IEEE 754 arithmetic, either byte order. Public domain.
 */

#include <float.h>
#include <limits.h>
#include <math.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PROGRAM "ordinance"

#define BITS_PER_BYTE	 8
#define FLOAT_RADIX	 2
#define FLOAT_MANT_BITS	 24 /* IEEE 754 single precision */
#define DOUBLE_MANT_BITS 53 /* IEEE 754 double precision */

#if CHAR_BIT != BITS_PER_BYTE
#error "this program needs 8-bit bytes"
#endif
#if FLT_RADIX != FLOAT_RADIX || FLT_MANT_DIG != FLOAT_MANT_BITS || \
	DBL_MANT_DIG != DOUBLE_MANT_BITS
#error "this program needs IEEE 754 float and double"
#endif
#if !defined(FLT_EVAL_METHOD) || FLT_EVAL_METHOD != 0
#error "this program needs float and double kept in their own precision"
#endif

#ifdef __GNUC__
#define NORETURN      __attribute__((noreturn))
#define PRINTF_FORMAT __attribute__((format(printf, 1, 2)))
#else
#define NORETURN
#define PRINTF_FORMAT
#endif

/* Break the build when a compile-time condition is true */
#define BUILD_BUG_ON(cond) ((void)sizeof(char[1 - 2 * !!(cond)]))

/*
 * Helpers
 */

static NORETURN PRINTF_FORMAT void
die(const char *fmt, ...)
{
	va_list ap;

	fputs(PROGRAM ": ", stderr);
	va_start(ap, fmt);
	vfprintf(stderr, fmt, ap);
	va_end(ap);
	fputc('\n', stderr);
	exit(EXIT_FAILURE);
}

static size_t
size_min(size_t a, size_t b)
{
	return a < b ? a : b;
}

static size_t
size_max(size_t a, size_t b)
{
	return a > b ? a : b;
}

/* Allocate @n zeroed objects of @size bytes each; never returns NULL */
static void *
xcalloc(size_t n, size_t size)
{
	void *p = calloc(n ? n : 1, size);

	if (!p)
		die("out of memory");
	return p;
}

/*
 * A fused a * b + c rounds once; a multiply followed by an add rounds twice.
 * The values below make the two disagree, so the result tells how this
 * binary was built.
 */
static void
check_arithmetic(void)
{
	volatile double a = 1.0 + DBL_EPSILON;
	volatile double b = 1.0 - DBL_EPSILON;
	volatile double c = -1.0;
	double zero_unless_fused = a * b + c;

	if (zero_unless_fused != 0.0)
		die("built with fused multiply-add; use -ffp-contract=off");
}

/*
 * Reading a file: every number in one is little-endian
 */

struct reader {
	const char *path; /* for messages */
	uint8_t *data;	  /* the whole file */
	size_t size;	  /* its length in bytes */
	size_t pos;	  /* offset of the next unread byte */
};

/* Reject the file @r is reading: it does not follow SPEC.txt */
static NORETURN void
bad_file(const struct reader *r, const char *what)
{
	die("%s: %s (at byte %zu)", r->path, what, r->pos);
}

/* Return the length of @f in bytes, or -1 */
static long
file_size(FILE *f)
{
	long size;

	if (fseek(f, 0, SEEK_END))
		return -1;
	size = ftell(f);
	if (fseek(f, 0, SEEK_SET))
		return -1;
	return size;
}

static void
reader_open(struct reader *r, const char *path)
{
	FILE *f = fopen(path, "rb");
	long size;

	if (!f)
		die("cannot open %s", path);
	size = file_size(f);
	if (size < 0)
		die("cannot read %s", path);
	r->path = path;
	r->data = xcalloc((size_t)size, sizeof(*r->data));
	r->size = (size_t)size;
	r->pos = 0;
	if (fread(r->data, sizeof(*r->data), r->size, f) != r->size)
		die("cannot read %s", path);
	fclose(f);
}

/* Close a file that should now be read to its end */
static void
reader_close(struct reader *r)
{
	if (r->pos != r->size)
		bad_file(r, "bytes left over");
	free(r->data);
}

/* Return the next @n bytes and step past them */
static const uint8_t *
reader_bytes(struct reader *r, size_t n)
{
	const uint8_t *p = r->data + r->pos;

	if (n > r->size - r->pos)
		bad_file(r, "the file is cut short");
	r->pos += n;
	return p;
}

/* Read an unsigned number stored in @n_bytes bytes */
static uint32_t
reader_uint(struct reader *r, size_t n_bytes)
{
	const uint8_t *p = reader_bytes(r, n_bytes);
	uint32_t v = 0;

	while (n_bytes--)
		v = v << BITS_PER_BYTE | p[n_bytes];
	return v;
}

static uint32_t
reader_u16(struct reader *r)
{
	return reader_uint(r, sizeof(uint16_t));
}

static uint32_t
reader_u32(struct reader *r)
{
	return reader_uint(r, sizeof(uint32_t));
}

static float
reader_f32(struct reader *r)
{
	uint32_t bits = reader_u32(r);
	float f;

	BUILD_BUG_ON(sizeof(f) != sizeof(bits));
	memcpy(&f, &bits, sizeof(f));
	return f;
}

/* Check the tag and the version number that open a file */
static void
reader_magic(struct reader *r, const char *magic, uint32_t version)
{
	size_t len = strlen(magic);

	if (memcmp(reader_bytes(r, len), magic, len))
		die("%s: not an %s file", r->path, magic);
	if (reader_u32(r) != version)
		die("%s: not %s version %u", r->path, magic,
		    (unsigned int)version);
}

/* Read @n float values */
static float *
read_floats(struct reader *r, size_t n)
{
	float *v = xcalloc(n, sizeof(*v));
	size_t i;

	for (i = 0; i < n; i++)
		v[i] = reader_f32(r);
	return v;
}

/*
 * Matrices (SPEC.txt section 3): a value is a whole number times the
 * matrix's step, and the whole numbers are stored as symbols under a
 * canonical prefix code.
 */

#define CODE_MAX_BITS	 15  /* longest code */
#define CODE_MAX_SYMBOLS 255 /* the whole numbers -127 .. 127 */

struct matrix_code {
	double step;			   /* value of one unit */
	double zero;			   /* symbol that stands for 0 */
	uint32_t count[CODE_MAX_BITS + 1]; /* codes of each length */
	uint8_t symbol[CODE_MAX_SYMBOLS];  /* symbols in code order */
};

struct bit_reader {
	const uint8_t *data; /* the bytes that hold the bits */
	size_t size;	     /* how many bytes */
	size_t pos;	     /* the byte being read */
	unsigned int used;   /* bits of that byte already read */
};

/* Count the codes of each length and check that they form a prefix code */
static void
code_count(struct matrix_code *code, const uint8_t *lengths, size_t n,
	   const struct reader *r)
{
	uint32_t unused = 1;
	size_t i;

	memset(code->count, 0, sizeof(code->count));
	for (i = 0; i < n; i++) {
		if (lengths[i] > CODE_MAX_BITS)
			bad_file(r, "a code is too long");
		code->count[lengths[i]]++;
	}
	code->count[0] = 0;
	for (i = 1; i <= CODE_MAX_BITS; i++) {
		unused <<= 1;
		if (code->count[i] > unused)
			bad_file(r, "more codes than a prefix code holds");
		unused -= code->count[i];
	}
}

/* List the symbols in code order: by code length, then by symbol */
static void
code_sort(struct matrix_code *code, const uint8_t *lengths, size_t n)
{
	uint32_t next[CODE_MAX_BITS + 1] = { 0 };
	size_t i;

	for (i = 1; i < CODE_MAX_BITS; i++)
		next[i + 1] = next[i] + code->count[i];
	for (i = 0; i < n; i++) {
		if (lengths[i])
			code->symbol[next[lengths[i]]++] = (uint8_t)i;
	}
}

/* Read what comes before a matrix's bits: step, zero symbol, code lengths */
static void
read_matrix_code(struct reader *r, struct matrix_code *code)
{
	const uint8_t *lengths;
	uint32_t zero, n_symbols;

	code->step = (double)reader_f32(r);
	zero = reader_u32(r);
	n_symbols = reader_u32(r);
	if (n_symbols > CODE_MAX_SYMBOLS || zero >= n_symbols)
		bad_file(r, "bad symbol count");
	code->zero = (double)zero;
	lengths = reader_bytes(r, n_symbols);
	code_count(code, lengths, n_symbols, r);
	code_sort(code, lengths, n_symbols);
}

/* Find the bytes that hold a matrix's @n codes */
static void
read_bits(struct reader *r, struct bit_reader *bits, size_t n)
{
	size_t size = reader_u32(r);

	if (size < n / BITS_PER_BYTE)
		bad_file(r, "too few bits for the matrix");
	bits->data = reader_bytes(r, size);
	bits->size = size;
	bits->pos = 0;
	bits->used = 0;
}

/* Return the next bit, the high bit of each byte first, or -1 at the end */
static int
bit_next(struct bit_reader *b)
{
	int bit;

	if (b->pos == b->size)
		return -1;
	bit = b->data[b->pos] >> (BITS_PER_BYTE - 1 - b->used) & 1;
	b->used = (b->used + 1) % BITS_PER_BYTE;
	if (!b->used)
		b->pos++;
	return bit;
}

/* Return nonzero if a whole byte of the bits is still unread */
static int
bits_left_over(const struct bit_reader *b)
{
	size_t next = b->used ? b->pos + 1 : b->pos;

	return next != b->size;
}

/* Read one code and return its symbol, or -1 if the bits hold none */
static int
code_next(const struct matrix_code *code, struct bit_reader *b)
{
	uint32_t value = 0; /* the bits read so far */
	uint32_t first = 0; /* first code of the current length */
	uint32_t index = 0; /* where that code's symbol is listed */
	int len, bit;

	for (len = 1; len <= CODE_MAX_BITS; len++) {
		bit = bit_next(b);
		if (bit < 0)
			return -1;
		value |= (uint32_t)bit;
		if (value - first < code->count[len])
			return code->symbol[index + value - first];
		index += code->count[len];
		first = (first + code->count[len]) << 1;
		value <<= 1;
	}
	return -1;
}

/* Read a [rows][cols] matrix */
static float *
read_matrix(struct reader *r, size_t rows, size_t cols)
{
	struct matrix_code code;
	struct bit_reader bits;
	size_t n = rows * cols;
	float *w;
	size_t i;

	read_matrix_code(r, &code);
	read_bits(r, &bits, n);
	w = xcalloc(n, sizeof(*w));
	for (i = 0; i < n; i++) {
		int symbol = code_next(&code, &bits);

		if (symbol < 0)
			bad_file(r, "bad code in a matrix");
		w[i] = (float)(((double)symbol - code.zero) * code.step);
	}
	if (bits_left_over(&bits))
		bad_file(r, "bytes left over after a matrix");
	return w;
}

/*
 * The model (SPEC.txt sections 3 and 4)
 */

#define ORDW_MAGIC   "ORDW"
#define ORDW_VERSION 2

/* Limits on the header's sizes; they keep every array below 2^31 values */
#define MAX_DIM	    16384
#define MAX_LAYERS  256
#define MAX_VOCAB   65536
#define MAX_SEQ_LEN 65536

#define ROPE_PAIR 2 /* RoPE turns values two at a time */

struct layer {
	float *attn_norm; /* [dim] gain of the norm before attention */
	float *wq;	  /* [dim][dim] makes the query */
	float *wk;	  /* [dim][dim] makes the key */
	float *wv;	  /* [dim][dim] makes the value */
	float *wo;	  /* [dim][dim] attention output */
	float *ffn_norm;  /* [dim] gain of the feed-forward norm */
	float *w1;	  /* [hidden_dim][dim] feed-forward gate */
	float *w2;	  /* [dim][hidden_dim] feed-forward output */
	float *w3;	  /* [hidden_dim][dim] feed-forward value */
	float *keys;	  /* [seq_len][dim] keys of the positions fed */
	float *values;	  /* [seq_len][dim] values of the same */
};

struct model {
	size_t dim;	      /* width of the model */
	size_t hidden_dim;    /* width inside a feed-forward block */
	size_t n_layers;      /* number of layers */
	size_t n_heads;	      /* attention heads per layer */
	size_t head_dim;      /* dim / n_heads */
	size_t vocab_size;    /* number of tokens */
	size_t seq_len;	      /* longest sequence the model takes */
	double norm_eps;      /* keeps a norm from dividing by zero */
	double rope_theta;    /* base of the RoPE angles */
	float *tok_emb;	      /* [vocab_size][dim] token embeddings */
	struct layer *layers; /* [n_layers] */
	float *final_norm;    /* [dim] gain of the last norm */
	/* work vectors of the forward pass */
	float *x;	  /* [dim] the residual stream */
	float *normed;	  /* [dim] x after a norm */
	float *query;	  /* [dim] this position's query */
	float *key;	  /* [dim] this position's key */
	float *value;	  /* [dim] this position's value */
	float *mixed;	  /* [dim] what attention gathered */
	float *delta;	  /* [dim] what a block adds to x */
	float *gate;	  /* [hidden_dim] feed-forward gate */
	float *hidden;	  /* [hidden_dim] feed-forward value */
	float *att;	  /* [seq_len] one head's attention weights */
	double *rope_cos; /* [head_dim / ROPE_PAIR] at this position */
	double *rope_sin; /* [head_dim / ROPE_PAIR] at this position */
	float *logits;	  /* [vocab_size] one score per token */
};

/* Return nonzero if @v is a count from 1 to @max */
static int
count_ok(size_t v, size_t max)
{
	return v >= 1 && v <= max;
}

static void
model_check_header(const struct model *m, const struct reader *r)
{
	if (!count_ok(m->dim, MAX_DIM) || !count_ok(m->hidden_dim, MAX_DIM) ||
	    !count_ok(m->n_layers, MAX_LAYERS) ||
	    !count_ok(m->n_heads, m->dim) ||
	    !count_ok(m->vocab_size, MAX_VOCAB) ||
	    !count_ok(m->seq_len, MAX_SEQ_LEN))
		bad_file(r, "a size in the header is out of range");
	if (m->dim % m->n_heads || m->dim / m->n_heads % ROPE_PAIR)
		bad_file(r, "the heads do not split the width evenly");
	if (!(m->norm_eps > 0.0) || !(m->rope_theta > 0.0))
		bad_file(r, "norm_eps and rope_theta must be positive");
}

static void
model_read_header(struct model *m, struct reader *r)
{
	reader_magic(r, ORDW_MAGIC, ORDW_VERSION);
	m->dim = reader_u32(r);
	m->hidden_dim = reader_u32(r);
	m->n_layers = reader_u32(r);
	m->n_heads = reader_u32(r);
	m->vocab_size = reader_u32(r);
	m->seq_len = reader_u32(r);
	m->norm_eps = (double)reader_f32(r);
	m->rope_theta = (double)reader_f32(r);
	model_check_header(m, r);
	m->head_dim = m->dim / m->n_heads;
}

static void
layer_read(struct layer *l, const struct model *m, struct reader *r)
{
	l->attn_norm = read_floats(r, m->dim);
	l->wq = read_matrix(r, m->dim, m->dim);
	l->wk = read_matrix(r, m->dim, m->dim);
	l->wv = read_matrix(r, m->dim, m->dim);
	l->wo = read_matrix(r, m->dim, m->dim);
	l->ffn_norm = read_floats(r, m->dim);
	l->w1 = read_matrix(r, m->hidden_dim, m->dim);
	l->w2 = read_matrix(r, m->dim, m->hidden_dim);
	l->w3 = read_matrix(r, m->hidden_dim, m->dim);
	l->keys = xcalloc(m->seq_len * m->dim, sizeof(*l->keys));
	l->values = xcalloc(m->seq_len * m->dim, sizeof(*l->values));
}

static void
layer_free(struct layer *l)
{
	free(l->attn_norm);
	free(l->wq);
	free(l->wk);
	free(l->wv);
	free(l->wo);
	free(l->ffn_norm);
	free(l->w1);
	free(l->w2);
	free(l->w3);
	free(l->keys);
	free(l->values);
}

static void
model_alloc_work(struct model *m)
{
	size_t n_pairs = m->head_dim / ROPE_PAIR;

	m->x = xcalloc(m->dim, sizeof(*m->x));
	m->normed = xcalloc(m->dim, sizeof(*m->normed));
	m->query = xcalloc(m->dim, sizeof(*m->query));
	m->key = xcalloc(m->dim, sizeof(*m->key));
	m->value = xcalloc(m->dim, sizeof(*m->value));
	m->mixed = xcalloc(m->dim, sizeof(*m->mixed));
	m->delta = xcalloc(m->dim, sizeof(*m->delta));
	m->gate = xcalloc(m->hidden_dim, sizeof(*m->gate));
	m->hidden = xcalloc(m->hidden_dim, sizeof(*m->hidden));
	m->att = xcalloc(m->seq_len, sizeof(*m->att));
	m->rope_cos = xcalloc(n_pairs, sizeof(*m->rope_cos));
	m->rope_sin = xcalloc(n_pairs, sizeof(*m->rope_sin));
	m->logits = xcalloc(m->vocab_size, sizeof(*m->logits));
}

static void
model_free_work(struct model *m)
{
	free(m->x);
	free(m->normed);
	free(m->query);
	free(m->key);
	free(m->value);
	free(m->mixed);
	free(m->delta);
	free(m->gate);
	free(m->hidden);
	free(m->att);
	free(m->rope_cos);
	free(m->rope_sin);
	free(m->logits);
}

static void
model_load(struct model *m, const char *path)
{
	struct reader r;
	size_t i;

	reader_open(&r, path);
	model_read_header(m, &r);
	m->tok_emb = read_matrix(&r, m->vocab_size, m->dim);
	m->layers = xcalloc(m->n_layers, sizeof(*m->layers));
	for (i = 0; i < m->n_layers; i++)
		layer_read(&m->layers[i], m, &r);
	m->final_norm = read_floats(&r, m->dim);
	reader_close(&r);
	model_alloc_work(m);
}

static void
model_free(struct model *m)
{
	size_t i;

	for (i = 0; i < m->n_layers; i++)
		layer_free(&m->layers[i]);
	free(m->layers);
	free(m->tok_emb);
	free(m->final_norm);
	model_free_work(m);
}

/* out = gain * x / sqrt(mean of x^2 + eps) */
static void
rmsnorm(float *out, const float *x, const float *gain, size_t n, double eps)
{
	double sum = 0.0;
	double scale;
	size_t i;

	for (i = 0; i < n; i++)
		sum += (double)x[i] * (double)x[i];
	scale = 1.0 / sqrt(sum / (double)n + eps);
	for (i = 0; i < n; i++)
		out[i] = (float)((double)gain[i] * (scale * (double)x[i]));
}

/* out = w x, for a [rows][cols] matrix @w */
static void
matvec(float *out, const float *w, const float *x, size_t rows, size_t cols)
{
	size_t i, j;

	for (i = 0; i < rows; i++) {
		const float *row = w + i * cols;
		double sum = 0.0;

		for (j = 0; j < cols; j++)
			sum += (double)row[j] * (double)x[j];
		out[i] = (float)sum;
	}
}

/* x += delta */
static void
add_to(float *x, const float *delta, size_t n)
{
	size_t i;

	for (i = 0; i < n; i++)
		x[i] = (float)((double)x[i] + (double)delta[i]);
}

/* Work out the RoPE angles of position @pos, one per pair of a head */
static void
rope_set_position(struct model *m, size_t pos)
{
	size_t i;

	for (i = 0; i < m->head_dim; i += ROPE_PAIR) {
		double exponent = (double)i / (double)m->head_dim;
		double freq = 1.0 / pow(m->rope_theta, exponent);
		double angle = (double)pos * freq;

		m->rope_cos[i / ROPE_PAIR] = cos(angle);
		m->rope_sin[i / ROPE_PAIR] = sin(angle);
	}
}

/* Turn every pair of every head in @v by the angles of this position */
static void
rope_rotate(const struct model *m, float *v)
{
	size_t i;

	for (i = 0; i < m->dim; i += ROPE_PAIR) {
		double c = m->rope_cos[i % m->head_dim / ROPE_PAIR];
		double s = m->rope_sin[i % m->head_dim / ROPE_PAIR];
		double a = (double)v[i];
		double b = (double)v[i + 1];

		v[i] = (float)(a * c - b * s);
		v[i + 1] = (float)(a * s + b * c);
	}
}

/* Score positions 0 .. @pos for one head; return the highest score */
static double
head_scores(struct model *m, const struct layer *l, size_t head, size_t pos)
{
	const float *query = m->query + head * m->head_dim;
	double max = -HUGE_VAL;
	size_t t, i;

	for (t = 0; t <= pos; t++) {
		const float *key = l->keys + t * m->dim + head * m->head_dim;
		double dot = 0.0;

		for (i = 0; i < m->head_dim; i++)
			dot += (double)query[i] * (double)key[i];
		m->att[t] = (float)(dot / sqrt((double)m->head_dim));
		if ((double)m->att[t] > max)
			max = (double)m->att[t];
	}
	return max;
}

/* Turn the scores of positions 0 .. @pos into weights that sum to 1 */
static void
head_softmax(struct model *m, size_t pos, double max)
{
	double sum = 0.0;
	size_t t;

	for (t = 0; t <= pos; t++) {
		m->att[t] = (float)exp((double)m->att[t] - max);
		sum += (double)m->att[t];
	}
	for (t = 0; t <= pos; t++)
		m->att[t] = (float)((double)m->att[t] / sum);
}

/* Gather one head's values of positions 0 .. @pos by their weights */
static void
head_mix(struct model *m, const struct layer *l, size_t head, size_t pos)
{
	size_t offset = head * m->head_dim;
	size_t t, i;

	for (i = 0; i < m->head_dim; i++) {
		double sum = 0.0;

		for (t = 0; t <= pos; t++)
			sum += (double)m->att[t] *
			       (double)l->values[t * m->dim + offset + i];
		m->mixed[offset + i] = (float)sum;
	}
}

static void
attention(struct model *m, struct layer *l, size_t pos)
{
	size_t d = m->dim;
	size_t head;

	rmsnorm(m->normed, m->x, l->attn_norm, d, m->norm_eps);
	matvec(m->query, l->wq, m->normed, d, d);
	matvec(m->key, l->wk, m->normed, d, d);
	matvec(m->value, l->wv, m->normed, d, d);
	rope_rotate(m, m->query);
	rope_rotate(m, m->key);
	memcpy(l->keys + pos * d, m->key, d * sizeof(*m->key));
	memcpy(l->values + pos * d, m->value, d * sizeof(*m->value));
	for (head = 0; head < m->n_heads; head++) {
		head_softmax(m, pos, head_scores(m, l, head, pos));
		head_mix(m, l, head, pos);
	}
	matvec(m->delta, l->wo, m->mixed, d, d);
	add_to(m->x, m->delta, d);
}

static void
feed_forward(struct model *m, const struct layer *l)
{
	size_t d = m->dim;
	size_t h = m->hidden_dim;
	size_t i;

	rmsnorm(m->normed, m->x, l->ffn_norm, d, m->norm_eps);
	matvec(m->gate, l->w1, m->normed, h, d);
	matvec(m->hidden, l->w3, m->normed, h, d);
	for (i = 0; i < h; i++) {
		double g = (double)m->gate[i];
		double silu = g / (1.0 + exp(-g));

		m->gate[i] = (float)(silu * (double)m->hidden[i]);
	}
	matvec(m->delta, l->w2, m->gate, d, h);
	add_to(m->x, m->delta, d);
}

/* Feed @token at position @pos; return the scores of the token after it */
static float *
model_forward(struct model *m, uint32_t token, size_t pos)
{
	size_t d = m->dim;
	size_t i;

	memcpy(m->x, m->tok_emb + token * d, d * sizeof(*m->x));
	rope_set_position(m, pos);
	for (i = 0; i < m->n_layers; i++) {
		attention(m, &m->layers[i], pos);
		feed_forward(m, &m->layers[i]);
	}
	rmsnorm(m->normed, m->x, m->final_norm, d, m->norm_eps);
	matvec(m->logits, m->tok_emb, m->normed, m->vocab_size, d);
	return m->logits;
}

/*
 * The tokenizer (SPEC.txt section 2): byte-pair encoding over bytes
 */

#define ORDT_MAGIC   "ORDT"
#define ORDT_VERSION 1

#define BYTE_TOKENS	(UCHAR_MAX + 1) /* ids of the single bytes */
#define TOKEN_ID_BITS	16		/* a merge names each part in 16 bits */
#define TOKEN_ID_MASK	0xFFFFu		/* the right part of a pair */
#define MAX_TOKEN_BYTES 1024		/* limit on the length of one token */

struct merge {
	uint32_t pair; /* left id << TOKEN_ID_BITS | right id */
	uint32_t rank; /* place in the file; low ranks merge first */
};

struct tokenizer {
	size_t n_merges;      /* number of merges */
	size_t vocab_size;    /* BYTE_TOKENS + n_merges + 1 */
	uint32_t eot;	      /* the end-of-text token, the last id */
	struct merge *merges; /* [n_merges] sorted by pair once loaded */
	size_t *start;	      /* [vocab_size + 1] where a token's bytes begin */
	uint8_t *bytes;	      /* the bytes of every token, back to back */
};

static const uint8_t *
token_bytes(const struct tokenizer *t, size_t id)
{
	return t->bytes + t->start[id];
}

static size_t
token_len(const struct tokenizer *t, size_t id)
{
	return t->start[id + 1] - t->start[id];
}

static uint32_t
merge_pair(uint32_t left, uint32_t right)
{
	return left << TOKEN_ID_BITS | right;
}

static int
merge_cmp(const void *a, const void *b)
{
	uint32_t x = ((const struct merge *)a)->pair;
	uint32_t y = ((const struct merge *)b)->pair;

	return (x > y) - (x < y);
}

/* Read the merges and work out where each token's bytes will begin */
static void
tokenizer_read_merges(struct tokenizer *t, struct reader *r)
{
	size_t id, len;

	for (id = 0; id < BYTE_TOKENS; id++)
		t->start[id + 1] = id + 1;
	for (id = BYTE_TOKENS; id < t->eot; id++) {
		struct merge *merge = &t->merges[id - BYTE_TOKENS];
		uint32_t left = reader_u16(r);
		uint32_t right = reader_u16(r);

		if (left >= id || right >= id)
			bad_file(r, "a merge uses a token made after it");
		len = token_len(t, left) + token_len(t, right);
		if (len > MAX_TOKEN_BYTES)
			bad_file(r, "a token is too long");
		merge->pair = merge_pair(left, right);
		merge->rank = (uint32_t)(id - BYTE_TOKENS);
		t->start[id + 1] = t->start[id] + len;
	}
	t->start[t->eot + 1] = t->start[t->eot]; /* <eot> has no bytes */
}

/* Spell out every token: one byte, or the bytes of its two parts */
static void
tokenizer_spell(struct tokenizer *t)
{
	size_t i;

	t->bytes = xcalloc(t->start[t->eot], sizeof(*t->bytes));
	for (i = 0; i < BYTE_TOKENS; i++)
		t->bytes[i] = (uint8_t)i;
	for (i = 0; i < t->n_merges; i++) {
		size_t left = t->merges[i].pair >> TOKEN_ID_BITS;
		size_t right = t->merges[i].pair & TOKEN_ID_MASK;
		uint8_t *dst = t->bytes + t->start[BYTE_TOKENS + i];

		memcpy(dst, token_bytes(t, left), token_len(t, left));
		memcpy(dst + token_len(t, left), token_bytes(t, right),
		       token_len(t, right));
	}
}

static void
tokenizer_load(struct tokenizer *t, const char *path)
{
	struct reader r;

	reader_open(&r, path);
	reader_magic(&r, ORDT_MAGIC, ORDT_VERSION);
	t->n_merges = reader_u32(&r);
	if (t->n_merges > MAX_VOCAB - BYTE_TOKENS - 1)
		bad_file(&r, "too many merges");
	t->eot = (uint32_t)(BYTE_TOKENS + t->n_merges);
	t->vocab_size = t->eot + 1;
	t->merges = xcalloc(t->n_merges, sizeof(*t->merges));
	t->start = xcalloc(t->vocab_size + 1, sizeof(*t->start));
	tokenizer_read_merges(t, &r);
	reader_close(&r);
	tokenizer_spell(t);
	qsort(t->merges, t->n_merges, sizeof(*t->merges), merge_cmp);
}

static void
tokenizer_free(struct tokenizer *t)
{
	free(t->merges);
	free(t->start);
	free(t->bytes);
}

/* Return the rank of the merge that joins @left and @right, or -1 */
static long
merge_rank(const struct tokenizer *t, uint32_t left, uint32_t right)
{
	struct merge want = { merge_pair(left, right), 0 };
	const struct merge *found;

	found = bsearch(&want, t->merges, t->n_merges, sizeof(want), merge_cmp);
	return found ? (long)found->rank : -1;
}

/* Find the adjacent pair with the lowest rank; return that rank or -1 */
static long
lowest_pair(const struct tokenizer *t, const uint32_t *ids, size_t n,
	    size_t *where)
{
	long best = -1;
	size_t i;

	for (i = 0; i + 1 < n; i++) {
		long rank = merge_rank(t, ids[i], ids[i + 1]);

		if (rank >= 0 && (best < 0 || rank < best)) {
			best = rank;
			*where = i;
		}
	}
	return best;
}

/* Replace each (@left, @right) by @merged, left to right; return the count */
static size_t
merge_pairs(uint32_t *ids, size_t n, uint32_t left, uint32_t right,
	    uint32_t merged)
{
	size_t in, out = 0;

	for (in = 0; in < n; in++) {
		if (in + 1 < n && ids[in] == left && ids[in + 1] == right) {
			ids[out++] = merged;
			in++;
		} else {
			ids[out++] = ids[in];
		}
	}
	return out;
}

/* Encode @text into @ids, which has room for strlen(@text) ids */
static size_t
tokenizer_encode(const struct tokenizer *t, const char *text, uint32_t *ids)
{
	size_t n = strlen(text);
	size_t where = 0;
	size_t i;
	long rank;

	for (i = 0; i < n; i++)
		ids[i] = (uint8_t)text[i];
	for (;;) {
		rank = lowest_pair(t, ids, n, &where);
		if (rank < 0)
			break;
		n = merge_pairs(ids, n, ids[where], ids[where + 1],
				BYTE_TOKENS + (uint32_t)rank);
	}
	return n;
}

/*
 * The command line
 */

#define DEFAULT_STEPS	    200
#define DEFAULT_TEMPERATURE 0.7
#define DEFAULT_TOP_P	    0.9
#define DEFAULT_PENALTY	    1.1
#define DEFAULT_SEED	    42
#define MAX_TEMPERATURE	    100.0
#define MAX_PENALTY	    100.0
#define PENALTY_OFF	    1.0

#define ARG_MODEL     1
#define ARG_TOKENIZER 2
#define ARG_PROMPT    3
#define ARG_OPTIONS   4

struct options {
	const char *model_path;	    /* the weights file */
	const char *tokenizer_path; /* the tokenizer file */
	const char *prompt;	    /* the text to continue */
	size_t steps;		    /* most tokens to write */
	double temperature;	    /* see struct sampler */
	double top_p;		    /* see struct sampler */
	double penalty;		    /* see struct sampler */
	uint32_t seed;		    /* seed of the random numbers */
	int print_ids;		    /* write token ids in place of text */
	int encode_only;	    /* write the prompt's ids and stop */
};

static NORETURN void
usage(void)
{
	fprintf(stderr,
		"usage: " PROGRAM " MODEL TOKENIZER PROMPT [options]\n"
		"  -n N      write at most N tokens (default %d)\n"
		"  -t T      temperature; 0 always takes the most likely\n"
		"            token (default %g)\n"
		"  -p P      top-p: draw from the most likely tokens that\n"
		"            hold P of the probability (default %g)\n"
		"  -r R      repetition penalty; 1 turns it off (default %g)\n"
		"  -s SEED   seed of the random numbers (default %d)\n"
		"  --ids     write token ids, one per line, not text\n"
		"  --encode  write the prompt's token ids and stop\n",
		DEFAULT_STEPS, DEFAULT_TEMPERATURE, DEFAULT_TOP_P,
		DEFAULT_PENALTY, DEFAULT_SEED);
	exit(EXIT_FAILURE);
}

/* Parse all of @text as a number from @min to @max */
static double
parse_number(const char *name, const char *text, double min, double max)
{
	char *end;
	double v = strtod(text, &end);

	if (!*text || *end || !(v >= min && v <= max))
		die("%s takes a number from %g to %g, not \"%s\"", name, min,
		    max, text);
	return v;
}

/* Parse all of @text as a whole number from 0 to @max */
static double
parse_whole(const char *name, const char *text, double max)
{
	double v = parse_number(name, text, 0.0, max);

	if (v != floor(v))
		die("%s takes a whole number, not \"%s\"", name, text);
	return v;
}

/* Set an option that takes no value; return 0 if @name is not one */
static int
set_flag(struct options *o, const char *name)
{
	if (!strcmp(name, "--ids"))
		o->print_ids = 1;
	else if (!strcmp(name, "--encode"))
		o->encode_only = 1;
	else
		return 0;
	return 1;
}

static void
set_option(struct options *o, const char *opt, const char *arg)
{
	if (!strcmp(opt, "-n"))
		o->steps = (size_t)parse_whole(opt, arg, MAX_SEQ_LEN);
	else if (!strcmp(opt, "-t"))
		o->temperature = parse_number(opt, arg, 0.0, MAX_TEMPERATURE);
	else if (!strcmp(opt, "-p"))
		o->top_p = parse_number(opt, arg, 0.0, 1.0);
	else if (!strcmp(opt, "-r"))
		o->penalty = parse_number(opt, arg, PENALTY_OFF, MAX_PENALTY);
	else if (!strcmp(opt, "-s"))
		o->seed = (uint32_t)parse_whole(opt, arg, UINT32_MAX);
	else
		usage();
}

static void
set_defaults(struct options *o)
{
	o->steps = DEFAULT_STEPS;
	o->temperature = DEFAULT_TEMPERATURE;
	o->top_p = DEFAULT_TOP_P;
	o->penalty = DEFAULT_PENALTY;
	o->seed = DEFAULT_SEED;
	o->print_ids = 0;
	o->encode_only = 0;
}

static void
parse_command_line(struct options *o, int argc, char **argv)
{
	int i;

	if (argc < ARG_OPTIONS)
		usage();
	set_defaults(o);
	o->model_path = argv[ARG_MODEL];
	o->tokenizer_path = argv[ARG_TOKENIZER];
	o->prompt = argv[ARG_PROMPT];
	for (i = ARG_OPTIONS; i < argc; i++) {
		if (set_flag(o, argv[i]))
			continue;
		if (i + 1 == argc)
			usage();
		set_option(o, argv[i], argv[i + 1]);
		i++;
	}
}

/*
 * Choosing the next token (SPEC.txt section 5)
 */

#define PENALTY_WINDOW 64 /* tokens the repetition penalty sees */

/* mulberry32, the random number generator SPEC.txt names */
#define RNG_INCREMENT 0x6D2B79F5u
#define RNG_SHIFT_A   15
#define RNG_SHIFT_B   7
#define RNG_SHIFT_C   14
#define RNG_ODD_A     1u
#define RNG_ODD_B     61u
#define RNG_RANGE     4294967296.0 /* 2^32 */

struct candidate {
	double prob;	/* probability after the temperature */
	uint32_t token; /* token id */
};

struct sampler {
	double temperature;	/* 0 always takes the most likely token */
	double top_p;		/* share of the probability to draw from */
	double penalty;		/* repetition penalty; PENALTY_OFF for none */
	uint32_t rng_state;	/* state of the random number generator */
	struct candidate *cand; /* [vocab_size] work array */
	uint8_t *seen;		/* [vocab_size] tokens already penalized */
};

static void
sampler_init(struct sampler *s, const struct options *o, size_t vocab_size)
{
	s->temperature = o->temperature;
	s->top_p = o->top_p;
	s->penalty = o->penalty;
	s->rng_state = o->seed;
	s->cand = xcalloc(vocab_size, sizeof(*s->cand));
	s->seen = xcalloc(vocab_size, sizeof(*s->seen));
}

static void
sampler_free(struct sampler *s)
{
	free(s->cand);
	free(s->seen);
}

/* Return the next random number, from 0 up to but not including 1 */
static double
rng_next(uint32_t *state)
{
	uint32_t t;

	*state += RNG_INCREMENT;
	t = *state;
	t = (t ^ (t >> RNG_SHIFT_A)) * (t | RNG_ODD_A);
	t ^= t + (t ^ (t >> RNG_SHIFT_B)) * (t | RNG_ODD_B);
	return (double)(t ^ (t >> RNG_SHIFT_C)) / RNG_RANGE;
}

/*
 * Make each token among the last PENALTY_WINDOW of @seq less likely, once,
 * and <eot> never: divide a positive score, multiply any other.
 */
static void
penalize(struct sampler *s, float *logits, const uint32_t *seq, size_t len,
	 uint32_t eot)
{
	size_t start = len > PENALTY_WINDOW ? len - PENALTY_WINDOW : 0;
	size_t i;

	if (s->penalty == PENALTY_OFF)
		return;
	for (i = start; i < len; i++) {
		double score = (double)logits[seq[i]];

		if (seq[i] == eot || s->seen[seq[i]])
			continue;
		s->seen[seq[i]] = 1;
		if (score > 0.0)
			logits[seq[i]] = (float)(score / s->penalty);
		else
			logits[seq[i]] = (float)(score * s->penalty);
	}
	for (i = start; i < len; i++)
		s->seen[seq[i]] = 0;
}

/* Return the token with the highest score, the lowest id on a tie */
static uint32_t
most_likely(const float *logits, size_t n)
{
	uint32_t best = 0;
	uint32_t i;

	for (i = 1; i < n; i++) {
		if (logits[i] > logits[best])
			best = i;
	}
	return best;
}

/* Order by probability, highest first, then by token id, lowest first */
static int
candidate_cmp(const void *a, const void *b)
{
	const struct candidate *x = a;
	const struct candidate *y = b;

	if (x->prob != y->prob)
		return x->prob < y->prob ? 1 : -1;
	return (x->token > y->token) - (x->token < y->token);
}

/* Fill and sort the candidates: the softmax of the scores / temperature */
static void
rank_candidates(struct sampler *s, const float *logits, size_t n, uint32_t best)
{
	double max = (double)logits[best];
	double sum = 0.0;
	uint32_t i;

	for (i = 0; i < n; i++) {
		double score = (double)logits[i];

		s->cand[i].token = i;
		s->cand[i].prob = exp((score - max) / s->temperature);
		sum += s->cand[i].prob;
	}
	if (isnan(sum))
		die("the model's scores are not numbers");
	for (i = 0; i < n; i++)
		s->cand[i].prob /= sum;
	qsort(s->cand, n, sizeof(*s->cand), candidate_cmp);
}

/* Draw from the most likely candidates that together reach top_p */
static uint32_t
draw_nucleus(struct sampler *s, size_t n)
{
	double mass = 0.0;
	double acc = 0.0;
	double target;
	size_t kept = n;
	size_t i;

	for (i = 0; i < n; i++) {
		mass += s->cand[i].prob;
		if (mass >= s->top_p) {
			kept = i + 1;
			break;
		}
	}
	target = rng_next(&s->rng_state) * mass;
	for (i = 0; i < kept; i++) {
		acc += s->cand[i].prob;
		if (target < acc)
			return s->cand[i].token;
	}
	return s->cand[kept - 1].token;
}

static uint32_t
sample(struct sampler *s, const float *logits, size_t n)
{
	uint32_t best = most_likely(logits, n);

	if (s->temperature <= 0.0)
		return best;
	rank_candidates(s, logits, n, best);
	return draw_nucleus(s, n);
}

/*
 * Writing text (SPEC.txt section 5)
 */

#define OUTPUT_SHARE 2 /* new tokens may claim 1 / 2 of the context */

/*
 * Start a sequence: <eot>, then the prompt's tokens. The new tokens reserve
 * room, o->steps of them or half the context if that is less, and a prompt
 * too long for the rest loses tokens from its front. Returns room for
 * @seq_len + 1 tokens and sets *@len to the number present.
 */
static uint32_t *
sequence_start(const struct tokenizer *t, const struct options *o,
	       size_t seq_len, size_t *len)
{
	size_t reserved = size_min(o->steps, seq_len / OUTPUT_SHARE);
	size_t size = size_max(strlen(o->prompt), seq_len) + 1;
	uint32_t *seq = xcalloc(size, sizeof(*seq));
	size_t n = tokenizer_encode(t, o->prompt, seq + 1);
	size_t kept = size_min(n, seq_len - 1 - reserved);

	seq[0] = t->eot;
	memmove(seq + 1, seq + 1 + n - kept, kept * sizeof(*seq));
	*len = kept + 1;
	return seq;
}

/* Write one new token: its bytes, or its id on a line of its own */
static void
emit(const struct tokenizer *t, const struct options *o, uint32_t token)
{
	if (o->print_ids)
		printf("%u\n", (unsigned int)token);
	else
		fwrite(token_bytes(t, token), sizeof(uint8_t),
		       token_len(t, token), stdout);
	fflush(stdout);
}

/* Feed the prompt, then write up to o->steps new tokens */
static void
generate(struct model *m, const struct tokenizer *t, struct sampler *s,
	 const struct options *o)
{
	size_t n, limit, pos;
	uint32_t *seq = sequence_start(t, o, m->seq_len, &n);

	limit = n + o->steps;
	for (pos = 0; pos < m->seq_len && n < limit; pos++) {
		float *logits = model_forward(m, seq[pos], pos);

		if (pos + 1 < n)
			continue;
		penalize(s, logits, seq, n, t->eot);
		seq[n] = sample(s, logits, m->vocab_size);
		if (seq[n] == t->eot)
			break;
		emit(t, o, seq[n]);
		n++;
	}
	free(seq);
}

/* Load the model and continue the prompt */
static void
run(const struct options *o, const struct tokenizer *t)
{
	struct model m;
	struct sampler s;

	model_load(&m, o->model_path);
	if (m.vocab_size != t->vocab_size)
		die("%s and %s differ in vocabulary size", o->model_path,
		    o->tokenizer_path);
	sampler_init(&s, o, m.vocab_size);
	if (!o->print_ids)
		fputs(o->prompt, stdout);
	generate(&m, t, &s, o);
	if (!o->print_ids)
		putchar('\n');
	sampler_free(&s);
	model_free(&m);
}

/* Write the prompt's token ids, one per line */
static void
print_encoding(const struct tokenizer *t, const char *prompt)
{
	uint32_t *ids = xcalloc(strlen(prompt), sizeof(*ids));
	size_t n = tokenizer_encode(t, prompt, ids);
	size_t i;

	for (i = 0; i < n; i++)
		printf("%u\n", (unsigned int)ids[i]);
	free(ids);
}

int
main(int argc, char **argv)
{
	struct options o;
	struct tokenizer t;

	parse_command_line(&o, argc, argv);
	check_arithmetic();
	tokenizer_load(&t, o.tokenizer_path);
	if (o.encode_only)
		print_encoding(&t, o.prompt);
	else
		run(&o, &t);
	tokenizer_free(&t);
	if (fflush(stdout) || ferror(stdout))
		die("cannot write the output");
	return EXIT_SUCCESS;
}
