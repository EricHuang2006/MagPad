#include "storage.h"
#include "estimator.h"
#include "board.h"
#include <string.h>

enum { MAGIC = 0x3143504d, HEADER_BYTES = 12, PAGE = 255 };  // "MPC1"
#define RECORD_ADDRESS 0x080FF800u

typedef struct {
    uint32_t magic, length, crc;
    uint8_t blob[CAL_MAX_BLOB];
} Record;
_Static_assert(sizeof(Record) <= FLASH_PAGE_SIZE, "calibration record must fit one flash page");

const uint8_t *storage_load(size_t *length) {
    const Record *record = (const Record *)RECORD_ADDRESS;
    if (record->magic != MAGIC || record->length > CAL_MAX_BLOB) return NULL;
    if (crc32(record->blob, record->length) != record->crc) return NULL;
    *length = record->length;
    return record->blob;
}

static int erase_page(void) {
    FLASH_EraseInitTypeDef erase = {.TypeErase=FLASH_TYPEERASE_PAGES, .Banks=FLASH_BANK_2, .Page=PAGE, .NbPages=1};
    uint32_t failed = 0;
    __HAL_FLASH_CLEAR_FLAG(FLASH_FLAG_ALL_ERRORS);
    return HAL_FLASHEx_Erase(&erase, &failed) == HAL_OK;
}

int storage_erase(void) {
    HAL_FLASH_Unlock();
    int ok = erase_page();
    HAL_FLASH_Lock();
    return ok;
}

int storage_save(const uint8_t *blob, size_t length) {
    static Record record;
    if (length > CAL_MAX_BLOB) return 0;
    memset(&record, 0xff, sizeof record);
    record.magic = MAGIC;
    record.length = length;
    record.crc = crc32(blob, length);
    memcpy(record.blob, blob, length);
    size_t bytes = (HEADER_BYTES + length + 7) & ~(size_t)7;

    HAL_FLASH_Unlock();
    int ok = erase_page();
    for (size_t offset = 0; ok && offset < bytes; offset += 8) {
        uint64_t word;
        memcpy(&word, (const uint8_t *)&record + offset, sizeof word);
        ok = HAL_FLASH_Program(FLASH_TYPEPROGRAM_DOUBLEWORD, RECORD_ADDRESS + offset, word) == HAL_OK;
    }
    HAL_FLASH_Lock();
    return ok && memcmp((const void *)RECORD_ADDRESS, &record, bytes) == 0;
}
