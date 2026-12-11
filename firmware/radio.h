#pragma once
#include <stdint.h>

void radio_init(void);
uint8_t radio_poll(void);
void radio_send(uint32_t seq, uint32_t tick, uint8_t token, uint8_t state,
                int16_t x, int16_t y, int16_t bx, int16_t by, int16_t bz);
