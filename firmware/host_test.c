// PC-only checks that the firmware's frame parser, calibration loader and lift detection
// agree with magpad_board.py. build.sh generates host_cases.h from the Python side.
#include "link.h"
#include "tracker.h"
#include <math.h>
#include <stdio.h>

typedef struct { uint8_t kind, value; uint16_t length; uint32_t crc; } LinkExpect;
typedef struct { const uint8_t *data; size_t length; const LinkExpect *expect; size_t count; } LinkCase;
typedef struct { const uint8_t *data; size_t length; int result; uint32_t crc; } BlobCase;
typedef struct { Field field; Position xy; float residual; } MeshCase;
typedef struct { Field sample; uint8_t state; Position xy; } LiftCase;
#include "tables.h"
#include "host_cases.h"
#define COUNT(a) (sizeof(a)/sizeof((a)[0]))

static Calibration calibration;
static unsigned failures;

static void check(int ok, const char *what, unsigned index) {
    if (!ok) {
        printf("FAIL %s %u\n", what, index);
        ++failures;
    }
}

static void test_link(void) {
    for (unsigned i = 0; i < COUNT(link_cases); ++i) {
        Link link = {0};
        size_t seen = 0;
        for (size_t k = 0; k < link_cases[i].length; ++k) {
            LinkEvent event = link_feed(&link, link_cases[i].data[k], 10);
            if (event == LINK_NONE) continue;
            if (seen >= link_cases[i].count) {
                check(0, "link extra event", i);
                break;
            }
            const LinkExpect *want = &link_cases[i].expect[seen++];
            check(event == want->kind, "link event kind", i);
            if (event == LINK_TOKEN) check(link.token == want->value, "link token", i);
            if (event == LINK_FRAME) {
                check(link.type == want->value && link.length == want->length, "link frame header", i);
                check(crc32(link_payload(&link), link.length) == want->crc, "link frame payload", i);
            }
        }
        check(seen == link_cases[i].count, "link event count", i);
    }
    // A frame abandoned midway must not swallow a token sent after the timeout.
    Link link = {0};
    link_feed(&link, LINK_SYNC, 0);
    link_feed(&link, LINK_MAGIC, 0);
    check(link_feed(&link, 42, LINK_TIMEOUT_MS + 1) == LINK_TOKEN && link.token == 42, "link timeout", 0);
}

static void test_blobs(void) {
    for (unsigned i = 0; i < COUNT(blob_cases); ++i) {
        int result = calibration_load(&calibration, blob_cases[i].data, blob_cases[i].length);
        check(result == blob_cases[i].result, "blob result", i);
        if (result == CAL_OK) check(calibration.crc == blob_cases[i].crc, "blob crc", i);
    }
    // blob_cases[1] is a 12x12 grid, the largest the board accepts.
    calibration_load(&calibration, blob_cases[1].data, blob_cases[1].length);
    check(calibration.triangle_count == CAL_MAX_TRIANGLES && calibration.edge_count == CAL_MAX_EDGES, "12x12 mesh size", 0);
    for (unsigned i = 0; i < COUNT(wide_mesh_cases); ++i) {
        Estimate e = estimate_mesh(&calibration, wide_mesh_cases[i].field);
        float error = hypotf(e.xy.x - wide_mesh_cases[i].xy.x, e.xy.y - wide_mesh_cases[i].xy.y);
        check(error <= 0.01f, "12x12 mesh position", i);
        check(fabsf(e.residual - wide_mesh_cases[i].residual) <= 0.05f + 1e-4f*wide_mesh_cases[i].residual,
              "12x12 mesh residual", i);
    }
}

static void test_lift(void) {
    calibration_load(&calibration, builtin_calibration, sizeof builtin_calibration);
    Tracker tracker = {0};
    unsigned lifted = 0;
    for (unsigned i = 0; i < COUNT(lift_cases); ++i) {
        Result r = {.seq=i, .request=1};
        tracker_update(&tracker, &calibration, &r, lift_cases[i].sample, 1);
        check(r.state == lift_cases[i].state, "lift state", i);
        if (r.state == TRACKING || r.state == LIFTED)
            check(hypotf(r.xy.x - lift_cases[i].xy.x, r.xy.y - lift_cases[i].xy.y) <= 0.01f, "lift position", i);
        lifted += r.state == LIFTED;
    }
    check(lifted > 0, "lift sequence reaches LIFTED", 0);
}

int main(void) {
    test_link();
    test_blobs();
    test_lift();
    printf("host tests %s (%zu link, %zu blob, %zu mesh, %zu tracker cases)\n", failures ? "FAILED" : "passed",
           COUNT(link_cases), COUNT(blob_cases), COUNT(wide_mesh_cases), COUNT(lift_cases));
    return failures != 0;
}
