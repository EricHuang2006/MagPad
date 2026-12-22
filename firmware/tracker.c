#include "tracker.h"
#include <math.h>

static void reset_lift(Tracker *t) {
    t->above = t->below = 0;
    t->lifted = t->has_anchor = 0;
}

// The magnet is lifted when its field no longer lies on the calibrated surface.
// While lifted, report the last position read clearly on the plane instead of the drifting estimate.
static void update_lift(Tracker *t, const Calibration *cal, Result *r) {
    if (cal->lift_on <= 0) return;
    if (r->lift > cal->lift_on) {
        t->below = 0;
        if (++t->above >= LIFT_ENTER_SAMPLES) t->lifted = 1;
    } else if (r->lift < cal->lift_off) {
        t->above = 0;
        if (t->lifted && ++t->below >= LIFT_EXIT_SAMPLES) t->lifted = 0;
        if (!t->lifted) {
            t->anchor = r->xy;
            t->has_anchor = 1;
        }
    } else {
        t->above = t->below = 0;
    }
    if (t->lifted) {
        r->state = LIFTED;
        if (t->has_anchor) r->xy = t->anchor;
    }
}

void tracker_update(Tracker *t, const Calibration *cal, Result *r, Field sample, int valid) {
    if (t->request != r->request) {
        *t = (Tracker){.request=r->request, .calibration=cal->crc};
    }
    if (t->calibration != cal->crc) {
        t->calibration = cal->crc;
        reset_lift(t);
    }
    r->state = IDLE;
    r->lift = 0;
    if (!valid) {
        r->state = SENSOR_ERROR;
        return;
    }
    if (!r->request) return;
    if (t->count < BASELINE_N) {
        t->samples[t->count++] = sample;
        t->background.x += sample.x;
        t->background.y += sample.y;
        t->background.z += sample.z;
        r->state = MEASURING;
        if (t->count < BASELINE_N) return;
        t->background.x /= BASELINE_N;
        t->background.y /= BASELINE_N;
        t->background.z /= BASELINE_N;
        for (unsigned i = 0; i < BASELINE_N; ++i) {
            Field d = minus(t->samples[i], t->background);
            t->noise_squared = fmaxf(t->noise_squared, dot(d, d));
        }
        r->state = NO_FIELD;
        return;
    }
    Field field = minus(sample, t->background);
    float strength = dot(field, field);
    r->state = NO_FIELD;
    if (!(strength > t->noise_squared)) {
        reset_lift(t);
        return;
    }
    r->state = TRACKING;
    Estimate mesh = estimate_mesh(cal, field);
#ifdef LIVE_KNN
    r->xy = estimate_knn(cal, field).xy;
#else
    r->xy = mesh.xy;
#endif
    r->lift = mesh.residual / sqrtf(strength);
    update_lift(t, cal, r);
}

static float median3(float a, float b, float c) {
    return fmaxf(fminf(a,b), fminf(fmaxf(a,b),c));
}

void filter_update(TraceFilter *f, Result *r) {
    if (r->state != TRACKING || r->request != f->last.request || r->calibration != f->last.calibration
        || r->seq != f->last.seq+1)
        f->run = 0;
    Result current = *r;
    if (r->state == TRACKING) {
        if (f->run >= 2) {
            r->xy.x = median3(f->older.x, f->last.xy.x, current.xy.x);
            r->xy.y = median3(f->older.y, f->last.xy.y, current.xy.y);
        }
        if (f->run < 2) ++f->run;
    }
    f->older = f->last.xy;
    f->last = current;
}
