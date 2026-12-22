#pragma once
#include <stddef.h>
#include <stdint.h>

typedef struct { float x, y, z; } Field;
typedef struct { float x, y; } Position;

static inline Field minus(Field a, Field b) {
    return (Field){a.x-b.x, a.y-b.y, a.z-b.z};
}

static inline float dot(Field a, Field b) {
    return a.x*b.x + a.y*b.y + a.z*b.z;
}

// Calibration blob, version 1, little-endian (magpad_board.py writes the same layout):
//   u8 version, u8 n, u8 lift_on_percent, u8 lift_off_percent, u8[4] reserved,
//   f32 axis[n] (ascending, mm, shared by x and y),
//   i16 field[n*n][3] in quarter mG, background-corrected, index j*n+i is (axis[i], axis[j]).
enum {
    CAL_VERSION = 1,
    CAL_MIN_SIZE = 3,
    CAL_MAX_SIZE = 12,
    CAL_HEADER_BYTES = 8,
    CAL_MAX_MARKS = CAL_MAX_SIZE*CAL_MAX_SIZE,
    CAL_MAX_TRIANGLES = 2*(CAL_MAX_SIZE-1)*(CAL_MAX_SIZE-1),
    CAL_MAX_EDGES = 2*CAL_MAX_SIZE*(CAL_MAX_SIZE-1) + (CAL_MAX_SIZE-1)*(CAL_MAX_SIZE-1),
    CAL_MAX_BLOB = CAL_HEADER_BYTES + 4*CAL_MAX_SIZE + 6*CAL_MAX_MARKS,
};

enum CalibrationResult { CAL_OK, CAL_BAD_VERSION, CAL_BAD_SIZE, CAL_BAD_LENGTH, CAL_BAD_AXIS, CAL_NO_TRIANGLES };

typedef struct { Position xy; Field field; } Mark;
typedef struct {
    uint8_t a, b, c;
    Field ab, ac;
    float bb, bc, cc, inverse_det;
} Triangle;
typedef struct {
    uint8_t p, q;
    Field direction;
    float inverse_length_squared;
} Edge;

typedef struct {
    unsigned size, mark_count, triangle_count, edge_count;
    float lift_on, lift_off;  // residual / |field|; lift_on == 0 disables lift detection
    uint32_t crc;             // CRC-32 of the blob this calibration came from
    Mark marks[CAL_MAX_MARKS];
    Triangle triangles[CAL_MAX_TRIANGLES];
    Edge edges[CAL_MAX_EDGES];
} Calibration;

// residual is the distance in mG from the field to the calibrated surface.
typedef struct { Position xy; float residual; } Estimate;

uint32_t crc32(const uint8_t *data, size_t length);
int calibration_load(Calibration *calibration, const uint8_t *blob, size_t length);
Estimate estimate_knn(const Calibration *calibration, Field field);
Estimate estimate_mesh(const Calibration *calibration, Field field);
