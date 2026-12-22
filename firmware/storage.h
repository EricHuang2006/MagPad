#pragma once
#include <stddef.h>
#include <stdint.h>

// The last 2 KB flash page (bank 2, page 255) keeps one uploaded calibration across power cycles.
// The linker script stops the program 2 KB short of the end of flash.
const uint8_t *storage_load(size_t *length);
int storage_save(const uint8_t *blob, size_t length);
int storage_erase(void);
