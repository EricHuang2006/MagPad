#pragma once
#include <stdint.h>
#include "estimator.h"

// Host-to-board byte stream, shared by USB and the BLE control characteristic.
// A single nonzero byte outside a frame is the background request token, as before.
// A frame is: 0x00 'M' type length_lo length_hi payload[length] crc32_le(type..payload).
enum {
    LINK_SYNC = 0x00,
    LINK_MAGIC = 0x4d,
    LINK_MAX_PAYLOAD = 1 + CAL_MAX_BLOB,
    LINK_TIMEOUT_MS = 1000,
};

enum LinkCommand {
    LINK_QUERY = 1,        // no payload: report calibration status
    LINK_CALIBRATION = 2,  // u8 flags (bit 0: save to flash), then a calibration blob
    LINK_RESET = 3,        // no payload: forget the saved calibration, use the built-in one
};

typedef enum { LINK_NONE, LINK_TOKEN, LINK_FRAME, LINK_BAD_FRAME } LinkEvent;

typedef struct {
    uint8_t state, token, type;
    uint16_t length, received;
    uint32_t last_ms;
    uint8_t data[3 + LINK_MAX_PAYLOAD + 4];  // type, length, payload, crc
} Link;

LinkEvent link_feed(Link *link, uint8_t byte, uint32_t now_ms);
static inline const uint8_t *link_payload(const Link *link) { return link->data + 3; }
