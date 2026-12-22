#include "link.h"

enum { IDLE, MAGIC, HEADER, BODY };

static LinkEvent idle(Link *link, uint8_t byte) {
    if (byte == LINK_SYNC) {
        link->state = MAGIC;
        return LINK_NONE;
    }
    link->token = byte;
    return LINK_TOKEN;
}

LinkEvent link_feed(Link *link, uint8_t byte, uint32_t now_ms) {
    if (link->state != IDLE && (uint32_t)(now_ms - link->last_ms) > LINK_TIMEOUT_MS) link->state = IDLE;
    link->last_ms = now_ms;
    switch (link->state) {
    case IDLE:
        return idle(link, byte);
    case MAGIC:
        if (byte == LINK_SYNC) return LINK_NONE;
        if (byte != LINK_MAGIC) {
            link->state = IDLE;
            return idle(link, byte);
        }
        link->state = HEADER;
        link->received = 0;
        return LINK_NONE;
    case HEADER:
        link->data[link->received++] = byte;
        if (link->received < 3) return LINK_NONE;
        link->type = link->data[0];
        link->length = (uint16_t)(link->data[1] | link->data[2] << 8);
        if (link->length > LINK_MAX_PAYLOAD) {
            link->state = IDLE;
            return LINK_BAD_FRAME;
        }
        link->state = BODY;
        return LINK_NONE;
    default:
        link->data[link->received++] = byte;
        if (link->received < 3u + link->length + 4u) return LINK_NONE;
        link->state = IDLE;
        const uint8_t *tail = link->data + 3 + link->length;
        uint32_t expected = (uint32_t)tail[0] | (uint32_t)tail[1]<<8 | (uint32_t)tail[2]<<16 | (uint32_t)tail[3]<<24;
        return crc32(link->data, 3u + link->length) == expected ? LINK_FRAME : LINK_BAD_FRAME;
    }
}
