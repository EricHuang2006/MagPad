#pragma once
#include <stdint.h>
#include "estimator.h"

enum TrackingState { IDLE, MEASURING, NO_FIELD, TRACKING, SENSOR_ERROR, LIFTED };
// Samples in a row over lift_on before LIFTED, and under lift_off before tracking resumes.
enum { BASELINE_N = 20, LIFT_ENTER_SAMPLES = 2, LIFT_EXIT_SAMPLES = 3 };

typedef struct {
    uint32_t request, calibration;
    unsigned count;
    Field samples[BASELINE_N], background;
    float noise_squared;
    unsigned above, below;
    int lifted, has_anchor;
    Position anchor;  // last position read clearly on the calibrated plane
} Tracker;

typedef struct {
    uint32_t seq, tick, start, request, calibration;
    uint8_t state;
    Position xy;
    Field raw;
    float lift;  // residual / |field|, 0 unless the magnet is present
} Result;

typedef struct {
    Result last;
    Position older;
    unsigned run;
} TraceFilter;

void tracker_update(Tracker *tracker, const Calibration *calibration, Result *result, Field field, int valid);
void filter_update(TraceFilter *filter, Result *result);
