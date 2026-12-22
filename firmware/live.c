#include "board.h"
#include "tracker.h"
#ifndef RAW_TRACE
#include "link.h"
#include "storage.h"
#include "tables.h"
#include <string.h>
#endif
#include "stm32l475e_iot01_magneto.h"
#include "cmsis_os2.h"
#include <math.h>
#include <stdio.h>
#ifdef WITH_BLE
#include "radio.h"
#endif

enum { DEPTH = 8 };
typedef struct {
    uint32_t seq, tick, start, request;
    Field field;
    int valid;
} Reading;
static osMessageQueueId_t raw_queue;
static osSemaphoreId_t ready;
static volatile uint32_t irq_seq, irq_ms, irq_cycles, requested;
static volatile uint32_t acquisition_faults, raw_drops;
#ifndef RAW_TRACE
static osMessageQueueId_t estimated_queue, filtered_queue;
static volatile uint32_t estimate_drops, filter_drops;

// Estimate owns the active calibration. Comms hands it a new blob through pending_* and
// learns the outcome from applied_*; the sequence numbers say which request is which.
enum Source { BUILTIN, SAVED, UNSAVED };
enum Outcome { OUTCOME_OK, OUTCOME_FRAME, OUTCOME_INVALID, OUTCOME_BUSY, OUTCOME_FLASH };
static Calibration calibration;
static uint8_t active_blob[CAL_MAX_BLOB], pending_blob[CAL_MAX_BLOB];
static size_t active_length, pending_length;
static volatile uint32_t pending_seq, applied_seq;
static volatile int applied_result;
static volatile uint32_t active_crc;
static volatile uint8_t active_size;
static enum Source boot_source;
static void fatal(const char *why);

static void publish_calibration(void) {
    active_crc = calibration.crc;
    active_size = (uint8_t)calibration.size;
}

static void load_boot_calibration(void) {
    size_t length = 0;
    const uint8_t *saved = storage_load(&length);
    if (saved && calibration_load(&calibration, saved, length) == CAL_OK) {
        memcpy(active_blob, saved, length);
        active_length = length;
        boot_source = SAVED;
    } else {
        if (calibration_load(&calibration, builtin_calibration, sizeof builtin_calibration) != CAL_OK)
            fatal("ERROR built-in calibration\r\n");
        memcpy(active_blob, builtin_calibration, sizeof builtin_calibration);
        active_length = sizeof builtin_calibration;
        boot_source = BUILTIN;
    }
    publish_calibration();
}

static void apply_pending_calibration(void) {
    uint32_t seq = pending_seq;
    __DMB();
    int result = calibration_load(&calibration, pending_blob, pending_length);
    if (result == CAL_OK) {
        memcpy(active_blob, pending_blob, pending_length);
        active_length = pending_length;
    } else {
        calibration_load(&calibration, active_blob, active_length);
    }
    publish_calibration();
    applied_result = result;
    __DMB();
    applied_seq = seq;
}
#endif

static void fatal(const char *why) {
    board_print(why);
    for (;;) __WFI();
}

void EXTI9_5_IRQHandler(void) {
    if (__HAL_GPIO_EXTI_GET_IT(GPIO_PIN_8)) {
        __HAL_GPIO_EXTI_CLEAR_IT(GPIO_PIN_8);
        irq_ms = HAL_GetTick();
        irq_cycles = DWT->CYCCNT;
        ++irq_seq;
        osSemaphoreRelease(ready);
    }
}

static void init_sensor(void) {
    const uint8_t address = LIS3MDL_MAG_I2C_ADDRESS_HIGH;
    const uint8_t setting = LIS3MDL_MAG_OM_XY_HIGH | LIS3MDL_MAG_ODR_80_HZ;
    if (BSP_MAGNETO_Init() != MAGNETO_OK) fatal("ERROR LIS3MDL init\r\n");
    SENSOR_IO_Write(address, LIS3MDL_MAG_CTRL_REG1, setting);
    if (SENSOR_IO_Read(address, LIS3MDL_MAG_CTRL_REG1) != setting)
        fatal("ERROR LIS3MDL 80 Hz configuration\r\n");
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_SYSCFG_CLK_ENABLE();
    GPIO_InitTypeDef gpio = {.Pin=GPIO_PIN_8, .Mode=GPIO_MODE_IT_RISING, .Pull=GPIO_NOPULL};
    HAL_GPIO_Init(GPIOC, &gpio);
    __HAL_GPIO_EXTI_CLEAR_IT(GPIO_PIN_8);
    HAL_NVIC_SetPriority(EXTI9_5_IRQn, 6, 0);
    HAL_NVIC_EnableIRQ(EXTI9_5_IRQn);
    // Consume any sample already pending when EXTI was armed, allowing the next edge.
    uint8_t discard[6];
    SENSOR_IO_ReadMultiple(address, LIS3MDL_MAG_OUTX_L | 0x80, discard, 6);
}

static void acquire(void *argument) {
    (void)argument;
    init_sensor();
    uint32_t previous = 0;
    for (;;) {
        osStatus_t status = osSemaphoreAcquire(ready, 100);
        uint32_t mask = __get_PRIMASK();
        __disable_irq();
        Reading r = {.seq=irq_seq, .tick=irq_ms, .start=irq_cycles, .request=requested};
        __set_PRIMASK(mask);
        uint8_t bytes[6];
        const uint8_t addr = LIS3MDL_MAG_I2C_ADDRESS_HIGH;
        uint8_t flags = SENSOR_IO_Read(addr, LIS3MDL_MAG_STATUS_REG);
        if (status == osOK && r.seq == previous) continue;
        if (r.seq-previous > 1) acquisition_faults += r.seq-previous-1;
        previous = r.seq;
        if (flags & 0x80) ++acquisition_faults;
        if ((flags & 8) && SENSOR_IO_ReadMultiple(addr, LIS3MDL_MAG_OUTX_L | 0x80, bytes, 6) == HAL_OK
            && status == osOK) {
            float axes[3];
            for (unsigned i=0; i<3; ++i) {
                int16_t raw = (int16_t)(bytes[2*i] | (uint16_t)bytes[2*i+1]<<8);
                axes[i] = (int)(raw * LIS3MDL_MAG_SENSITIVITY_FOR_FS_4GA);
            }
            r.field = (Field){axes[0], axes[1], axes[2]};
            r.valid = 1;
        } else {
            ++acquisition_faults;
        }
        if (osMessageQueuePut(raw_queue, &r, 0, 0) != osOK) ++raw_drops;
    }
}

#ifdef RAW_TRACE
static void comms(void *argument) {
    (void)argument;
    for (;;) {
        Reading sample;
        if (osMessageQueueGet(raw_queue, &sample, NULL, osWaitForever) != osOK || !sample.valid) continue;
        char line[56];
        snprintf(line, sizeof line, "%lu,%d,%d,%d\r\n", (unsigned long)sample.tick,
                 (int)sample.field.x, (int)sample.field.y, (int)sample.field.z);
        board_print(line);
    }
}
#else
static void estimate(void *argument) {
    (void)argument;
    Tracker tracker = {0};
    for (;;) {
        Reading r;
        osMessageQueueGet(raw_queue, &r, NULL, osWaitForever);
        if (pending_seq != applied_seq) apply_pending_calibration();
        Result out = {.seq=r.seq, .tick=r.tick, .start=r.start, .request=r.request,
                      .calibration=calibration.crc, .raw=r.field};
        tracker_update(&tracker, &calibration, &out, r.field, r.valid);
        if (osMessageQueuePut(estimated_queue, &out, 0, 0) != osOK) ++estimate_drops;
    }
}

static void filter(void *argument) {
    (void)argument;
    TraceFilter filter_state = {0};
    for (;;) {
        Result r;
        osMessageQueueGet(estimated_queue, &r, NULL, osWaitForever);
        filter_update(&filter_state, &r);
        if (osMessageQueuePut(filtered_queue, &r, 0, 0) != osOK) ++filter_drops;
    }
}

// Low byte echoes the GUI command; upper bits distinguish successive requests.
static void request_background(uint8_t token) {
    if (token) requested = ((requested & 0xffffff00u) + 256u) | token;
}

static int16_t clamp_i16(float value) {
    long v = lroundf(value);
    if (v < -32768L) return -32768;
    if (v > 32767L) return 32767;
    return (int16_t)v;
}

typedef struct {
    enum Source source;
    enum Outcome outcome;
    uint32_t counter, handled_seq, next_report;
    uint8_t flags, kind;
} Status;

static const char *const source_names[] = {"builtin", "saved", "ram"};
static const char *const outcome_names[] = {"ok", "frame", "invalid", "busy", "flash"};

// USB: C,version,size,source,crc,result,counter. BLE: the same fields in the status characteristic.
static void report(const Status *status) {
    char line[64];
    uint32_t crc = active_crc;
    snprintf(line, sizeof line, "C,1,%u,%s,%08lx,%s,%lu\r\n", (unsigned)active_size, source_names[status->source],
             (unsigned long)crc, outcome_names[status->outcome], (unsigned long)status->counter);
    board_print(line);
#ifdef WITH_BLE
    uint8_t data[12] = {1, active_size, (uint8_t)status->source, (uint8_t)status->outcome};
    memcpy(data+4, &crc, 4);
    memcpy(data+8, &status->counter, 4);
    radio_set_status(data, sizeof data);
#endif
}

static void answer(Status *status, enum Outcome outcome) {
    status->outcome = outcome;
    ++status->counter;
    report(status);
}

static void command(Status *status, const Link *link) {
    const uint8_t *payload = link_payload(link);
    if (link->type == LINK_QUERY && link->length == 0) {
        report(status);
        return;
    }
    if ((link->type == LINK_CALIBRATION && link->length > 1) || (link->type == LINK_RESET && link->length == 0)) {
        if (pending_seq != applied_seq || status->handled_seq != applied_seq) {
            answer(status, OUTCOME_BUSY);
            return;
        }
        status->kind = link->type;
        if (link->type == LINK_CALIBRATION) {
            status->flags = payload[0];
            pending_length = link->length - 1u;
            memcpy(pending_blob, payload + 1, pending_length);
        } else {
            pending_length = sizeof builtin_calibration;
            memcpy(pending_blob, builtin_calibration, pending_length);
        }
        __DMB();
        ++pending_seq;
        return;
    }
    answer(status, OUTCOME_INVALID);
}

// Called once Estimate has switched maps, so only a calibration that loaded is ever saved.
static void finish_command(Status *status) {
    status->handled_seq = applied_seq;
    __DMB();
    if (applied_result != CAL_OK) {
        answer(status, OUTCOME_INVALID);
        return;
    }
    enum Outcome outcome = OUTCOME_OK;
    if (status->kind == LINK_RESET) {
        status->source = BUILTIN;
        if (!storage_erase()) outcome = OUTCOME_FLASH;
    } else if (status->flags & 1) {
        status->source = storage_save(pending_blob, pending_length) ? SAVED : UNSAVED;
        if (status->source != SAVED) outcome = OUTCOME_FLASH;
    } else {
        status->source = UNSAVED;
    }
    answer(status, outcome);
}

static void receive(Status *status, Link *link, int byte) {
    switch (link_feed(link, (uint8_t)byte, HAL_GetTick())) {
    case LINK_TOKEN: request_background(link->token); break;
    case LINK_FRAME: command(status, link); break;
    case LINK_BAD_FRAME: answer(status, OUTCOME_FRAME); break;
    default: break;
    }
}

static void comms(void *argument) {
    (void)argument;
    static Link usb, ble;
    Status status = {.source=boot_source, .outcome=OUTCOME_OK};
    report(&status);
    for (;;) {
        for (int byte; (byte = board_getchar()) >= 0;) receive(&status, &usb, byte);
#ifdef WITH_BLE
        radio_poll();
        for (int byte; (byte = radio_getchar()) >= 0;) receive(&status, &ble, byte);
#else
        (void)ble;
#endif
        if (status.handled_seq != applied_seq) finish_command(&status);
        if ((int32_t)(HAL_GetTick() - status.next_report) >= 0) {
            report(&status);
            status.next_report = HAL_GetTick() + 1000;
        }
        Result r;
        if (osMessageQueueGet(filtered_queue, &r, NULL, 2) != osOK || r.request != requested) continue;
        unsigned drops = acquisition_faults + raw_drops + estimate_drops + filter_drops;
        unsigned elapsed_us = (DWT->CYCCNT-r.start)/(SystemCoreClock/1000000);
        int x = (int)lroundf(r.xy.x*100), y = (int)lroundf(r.xy.y*100);
        int16_t bx = clamp_i16(r.raw.x), by = clamp_i16(r.raw.y), bz = clamp_i16(r.raw.z);
        char line[128];
        snprintf(line, sizeof line, "P,%lu,%lu,%u,%u,%d,%d,%u,%u,%d,%d,%d\r\n",
                 (unsigned long)r.seq, (unsigned long)r.tick, (uint8_t)r.request,
                 r.state, x, y, drops, elapsed_us, (int)bx, (int)by, (int)bz);
        board_print(line);
#ifdef WITH_BLE
        radio_send(r.seq, r.tick, (uint8_t)r.request, r.state, x, y, bx, by, bz);
#endif
    }
}
#endif

static void thread(osThreadFunc_t fn, const char *name, osPriority_t priority, unsigned stack) {
    const osThreadAttr_t attr = {.name=name,.priority=priority,.stack_size=stack};
    if (!osThreadNew(fn, NULL, &attr)) fatal("ERROR thread creation\r\n");
}

int main(void) {
    board_init();
#ifdef WITH_BLE
    radio_init();
#endif
    osKernelInitialize();
    ready = osSemaphoreNew(1, 0, NULL);
    raw_queue = osMessageQueueNew(DEPTH, sizeof(Reading), NULL);
    if (!ready || !raw_queue) fatal("ERROR acquisition allocation\r\n");
#ifndef RAW_TRACE
    estimated_queue = osMessageQueueNew(DEPTH, sizeof(Result), NULL);
    filtered_queue = osMessageQueueNew(DEPTH, sizeof(Result), NULL);
    if (!estimated_queue || !filtered_queue) fatal("ERROR pipeline allocation\r\n");
    load_boot_calibration();
#endif
    thread(acquire, "Acquire", osPriorityHigh, 2048);
#ifndef RAW_TRACE
    thread(estimate, "Estimate", osPriorityNormal, 3072);
    thread(filter, "Filter", osPriorityNormal, 1536);
#endif
    thread(comms, "Comms", osPriorityBelowNormal, 4096);
    osKernelStart();
    fatal("ERROR scheduler start\r\n");
}
