#include "estimator.h"
#include <float.h>
#include <math.h>
#include <string.h>

uint32_t crc32(const uint8_t *data, size_t length) {
    uint32_t crc = 0xffffffffu;
    while (length--) {
        crc ^= *data++;
        for (unsigned bit = 0; bit < 8; ++bit) crc = (crc >> 1) ^ (0xedb88320u & -(crc & 1u));
    }
    return ~crc;
}

static float read_f32(const uint8_t *p) {
    uint32_t bits = (uint32_t)p[0] | (uint32_t)p[1]<<8 | (uint32_t)p[2]<<16 | (uint32_t)p[3]<<24;
    float value;
    memcpy(&value, &bits, sizeof value);
    return value;
}

static float read_quarter_mg(const uint8_t *p) {
    return (int16_t)(p[0] | (uint16_t)p[1]<<8) * 0.25f;
}

static double dot_double(Field a, Field b) {
    return (double)a.x*b.x + (double)a.y*b.y + (double)a.z*b.z;
}

// Same triangles and edges, in the same order, as field_mesh.FieldMesh.
static void add_edge(Calibration *cal, uint8_t seen[], unsigned p, unsigned q, unsigned kind) {
    unsigned key = p*3 + kind;
    if (seen[key/8] & (1u << key%8)) return;
    seen[key/8] |= (uint8_t)(1u << key%8);
    Edge *e = &cal->edges[cal->edge_count++];
    e->p = (uint8_t)p;
    e->q = (uint8_t)q;
    e->direction = minus(cal->marks[q].field, cal->marks[p].field);
    double length = dot_double(e->direction, e->direction);
    e->inverse_length_squared = length ? (float)(1.0/length) : 0;
}

int calibration_load(Calibration *cal, const uint8_t *blob, size_t length) {
    enum { RIGHT, UP, DIAGONAL };
    if (length < CAL_HEADER_BYTES || blob[0] != CAL_VERSION) return CAL_BAD_VERSION;
    unsigned n = blob[1];
    if (n < CAL_MIN_SIZE || n > CAL_MAX_SIZE) return CAL_BAD_SIZE;
    if (length != CAL_HEADER_BYTES + 4*n + 6*n*n) return CAL_BAD_LENGTH;
    float axis[CAL_MAX_SIZE];
    for (unsigned i = 0; i < n; ++i) {
        axis[i] = read_f32(blob + CAL_HEADER_BYTES + 4*i);
        if (!isfinite(axis[i]) || (i && !(axis[i] > axis[i-1]))) return CAL_BAD_AXIS;
    }

    cal->size = n;
    cal->mark_count = n*n;
    cal->triangle_count = cal->edge_count = 0;
    cal->lift_on = blob[2] / 100.0f;
    cal->lift_off = blob[3] / 100.0f;
    const uint8_t *fields = blob + CAL_HEADER_BYTES + 4*n;
    for (unsigned j = 0; j < n; ++j) {
        for (unsigned i = 0; i < n; ++i) {
            const uint8_t *f = fields + 6*(j*n + i);
            cal->marks[j*n + i] = (Mark){{axis[i], axis[j]},
                {read_quarter_mg(f), read_quarter_mg(f+2), read_quarter_mg(f+4)}};
        }
    }

    uint8_t seen[(CAL_MAX_MARKS*3 + 7)/8] = {0};
    for (unsigned i = 0; i+1 < n; ++i) {
        for (unsigned j = 0; j+1 < n; ++j) {
            unsigned a = j*n + i, c = (j+1)*n + i+1;
            unsigned corners[2] = {j*n + i+1, (j+1)*n + i};
            for (unsigned k = 0; k < 2; ++k) {
                unsigned b = corners[k];
                Field origin = cal->marks[a].field;
                Field ab = minus(cal->marks[b].field, origin), ac = minus(cal->marks[c].field, origin);
                double bb = dot_double(ab, ab), bc = dot_double(ab, ac), cc = dot_double(ac, ac);
                double det = bb*cc - bc*bc;
                if (det > 0) {
                    cal->triangles[cal->triangle_count++] = (Triangle){(uint8_t)a, (uint8_t)b, (uint8_t)c,
                        ab, ac, (float)bb, (float)bc, (float)cc, (float)(1.0/det)};
                }
                if (k == 0) {
                    add_edge(cal, seen, a, b, RIGHT);
                    add_edge(cal, seen, b, c, UP);
                } else {
                    add_edge(cal, seen, a, b, UP);
                    add_edge(cal, seen, b, c, RIGHT);
                }
                add_edge(cal, seen, a, c, DIAGONAL);
            }
        }
    }
    if (!cal->triangle_count) return CAL_NO_TRIANGLES;
    cal->crc = crc32(blob, length);
    return CAL_OK;
}

Estimate estimate_knn(const Calibration *cal, Field field) {
    float distances[CAL_MAX_MARKS], nearest[4] = {FLT_MAX, FLT_MAX, FLT_MAX, FLT_MAX};
    Position sum = {0}, exact = {0};
    unsigned matches = 0;
    for (size_t i = 0; i < cal->mark_count; ++i) {
        Field d = minus(field, cal->marks[i].field);
        float value = distances[i] = dot(d,d);
        if (value == 0) {
            exact.x += cal->marks[i].xy.x;
            exact.y += cal->marks[i].xy.y;
            ++matches;
        }
        for (size_t j = 0; j < 4; ++j) {
            if (value < nearest[j]) {
                float displaced = nearest[j];
                nearest[j] = value;
                value = displaced;
            }
        }
    }
    if (matches) return (Estimate){{exact.x / matches, exact.y / matches}, 0};
    float total = 0;
    for (size_t i = 0; i < cal->mark_count; ++i) {
        if (distances[i] <= nearest[3]) {
            float weight = 1.0f / sqrtf(distances[i]);
            total += weight;
            sum.x += weight * cal->marks[i].xy.x;
            sum.y += weight * cal->marks[i].xy.y;
        }
    }
    return (Estimate){{sum.x / total, sum.y / total}, sqrtf(nearest[0])};
}

Estimate estimate_mesh(const Calibration *cal, Field field) {
    Position best = {0};
    float best_error = FLT_MAX;
    for (size_t i = 0; i < cal->triangle_count; ++i) {
        const Triangle *t = &cal->triangles[i];
        Position a = cal->marks[t->a].xy, b = cal->marks[t->b].xy, c = cal->marks[t->c].xy;
        Field d = minus(field, cal->marks[t->a].field);
        float along_b = dot(d, t->ab), along_c = dot(d, t->ac);
        float u = (t->cc*along_b - t->bc*along_c) * t->inverse_det;
        float v = (t->bb*along_c - t->bc*along_b) * t->inverse_det;
        if (u < 0 || v < 0 || u+v > 1) continue;
        Field residual = {d.x-u*t->ab.x-v*t->ac.x, d.y-u*t->ab.y-v*t->ac.y, d.z-u*t->ab.z-v*t->ac.z};
        float error = dot(residual, residual);
        if (error < best_error) {
            best_error = error;
            best.x = a.x + u*(b.x-a.x) + v*(c.x-a.x);
            best.y = a.y + u*(b.y-a.y) + v*(c.y-a.y);
        }
    }
    for (size_t i = 0; i < cal->edge_count; ++i) {
        const Edge *e = &cal->edges[i];
        Position p = cal->marks[e->p].xy, q = cal->marks[e->q].xy;
        Field d = minus(field, cal->marks[e->p].field);
        float t = fminf(1, fmaxf(0, dot(d, e->direction)*e->inverse_length_squared));
        Field residual = {d.x-t*e->direction.x, d.y-t*e->direction.y, d.z-t*e->direction.z};
        float error = dot(residual, residual);
        if (error < best_error) {
            best_error = error;
            best.x = p.x + t*(q.x-p.x);
            best.y = p.y + t*(q.y-p.y);
        }
    }
    return (Estimate){best, sqrtf(best_error)};
}
