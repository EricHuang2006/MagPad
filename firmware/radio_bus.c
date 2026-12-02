#include "board.h"
#include "hci_tl.h"
#include <string.h>

enum { HEADER_BYTES = 5, READY = 0x02, WRITE = 0x0a, READ = 0x0b, SPI_TIMEOUT_MS = 5 };
static SPI_HandleTypeDef spi;

// B-L475E-IOT01A BlueNRG: SPI3 on PC10/11/12, CS on PD13, reset on PA8, DRDY on PE6.
// The radio is polled by Comms because PE6 and the magnetometer PC8 share an IRQ.
static int32_t spi_init(void *config) {
    (void)config;
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_GPIOD_CLK_ENABLE();
    __HAL_RCC_GPIOE_CLK_ENABLE();
    __HAL_RCC_SPI3_CLK_ENABLE();

    GPIO_InitTypeDef pin = {.Mode=GPIO_MODE_OUTPUT_PP, .Pull=GPIO_NOPULL, .Speed=GPIO_SPEED_FREQ_HIGH};
    HAL_GPIO_WritePin(GPIOD, GPIO_PIN_13, GPIO_PIN_SET);
    pin.Pin = GPIO_PIN_13;
    HAL_GPIO_Init(GPIOD, &pin);
    HAL_GPIO_WritePin(GPIOA, GPIO_PIN_8, GPIO_PIN_SET);
    pin.Pin = GPIO_PIN_8;
    HAL_GPIO_Init(GPIOA, &pin);
    pin.Pin = GPIO_PIN_6;
    pin.Mode = GPIO_MODE_INPUT;
    HAL_GPIO_Init(GPIOE, &pin);
    pin.Pin = GPIO_PIN_10 | GPIO_PIN_11 | GPIO_PIN_12;
    pin.Mode = GPIO_MODE_AF_PP;
    pin.Alternate = GPIO_AF6_SPI3;
    HAL_GPIO_Init(GPIOC, &pin);

    spi.Instance = SPI3;
    spi.Init = (SPI_InitTypeDef){
        .Mode=SPI_MODE_MASTER, .Direction=SPI_DIRECTION_2LINES, .DataSize=SPI_DATASIZE_8BIT,
        .CLKPolarity=SPI_POLARITY_LOW, .CLKPhase=SPI_PHASE_1EDGE, .NSS=SPI_NSS_SOFT,
        .BaudRatePrescaler=SPI_BAUDRATEPRESCALER_16, .FirstBit=SPI_FIRSTBIT_MSB,
        .TIMode=SPI_TIMODE_DISABLE, .CRCCalculation=SPI_CRCCALCULATION_DISABLE,
        .CRCPolynomial=7, .NSSPMode=SPI_NSS_PULSE_DISABLE,
    };
    return HAL_SPI_Init(&spi) == HAL_OK ? 0 : -1;
}

static int32_t spi_reset(void) {
    HAL_GPIO_WritePin(GPIOA, GPIO_PIN_8, GPIO_PIN_RESET);
    HAL_Delay(5);
    HAL_GPIO_WritePin(GPIOA, GPIO_PIN_8, GPIO_PIN_SET);
    HAL_Delay(10);
    return 0;
}

// Leave CS asserted between the header and payload.
static int select_radio(uint8_t command, uint8_t response[HEADER_BYTES]) {
    uint8_t header[HEADER_BYTES] = {command};
    HAL_GPIO_WritePin(GPIOD, GPIO_PIN_13, GPIO_PIN_RESET);
    return HAL_SPI_TransmitReceive(&spi, header, response, HEADER_BYTES, SPI_TIMEOUT_MS) == HAL_OK
        && response[0] == READY;
}

static int32_t spi_receive(uint8_t *buffer, uint16_t capacity) {
    uint8_t header[HEADER_BYTES];
    uint8_t dummy[HCI_READ_PACKET_SIZE];
    uint16_t count = 0;
    if (select_radio(READ, header)) {
        count = ((uint16_t)header[4] << 8) | header[3];
        if (count > capacity) count = capacity;
        if (count > sizeof dummy) count = sizeof dummy;
        memset(dummy, 0xff, count);
        if (count && HAL_SPI_TransmitReceive(&spi, dummy, buffer, count, SPI_TIMEOUT_MS) != HAL_OK)
            count = 0;
    }
    HAL_GPIO_WritePin(GPIOD, GPIO_PIN_13, GPIO_PIN_SET);
    return count;
}

static int32_t spi_send(uint8_t *buffer, uint16_t size) {
    uint8_t header[HEADER_BYTES];
    uint8_t discarded[HCI_MAX_PAYLOAD_SIZE];
    if (size > sizeof discarded) return -1;
    uint32_t start = HAL_GetTick();
    do {
        const int sent = select_radio(WRITE, header) && header[1] >= size
            && HAL_SPI_TransmitReceive(&spi, buffer, discarded, size, SPI_TIMEOUT_MS) == HAL_OK;
        HAL_GPIO_WritePin(GPIOD, GPIO_PIN_13, GPIO_PIN_SET);
        if (sent) return 0;
    } while ((uint32_t)(HAL_GetTick()-start) < 20);
    return -1;
}

static int32_t spi_tick(void) { return (int32_t)HAL_GetTick(); }

void hci_tl_lowlevel_init(void) {
    tHciIO bus = {.Init=spi_init, .Reset=spi_reset, .Receive=spi_receive, .Send=spi_send, .GetTick=spi_tick};
    hci_register_io_bus(&bus);
}

uint32_t magpad_hci_tick(void) {
    if (HAL_GPIO_ReadPin(GPIOE, GPIO_PIN_6) == GPIO_PIN_SET) hci_notify_asynch_evt(NULL);
    return HAL_GetTick();
}
