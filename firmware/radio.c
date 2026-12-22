#include "board.h"
#include "radio.h"
#include "hci.h"
#include "hci_le.h"
#include "hci_tl.h"
#include "hci_const.h"
#include "bluenrg_gap.h"
#include "bluenrg_aci_const.h"
#include "bluenrg_gap_aci.h"
#include "bluenrg_gatt_aci.h"
#include "bluenrg_hal_aci.h"
#include "link_layer.h"
#include "sm.h"
#include "hci_tl_interface.h"
#include <string.h>

// UUID 41b00000-9235-4fe6-b605-2651fe3625a1 in BlueNRG wire order.
// The notification, command and status characteristics use 0001, 0002 and 0003.
static const uint8_t service_uuid[16] = {0xa1,0x25,0x36,0xfe,0x51,0x26,0x05,0xb6,
                                        0xe6,0x4f,0x35,0x92,0x00,0x00,0xb0,0x41};
enum { CONTROL_BYTES = 20, STATUS_BYTES = 12, RX_BYTES = 512 };
static uint16_t service, stream, control, status;
static uint8_t rx_buffer[RX_BYTES];
static uint16_t rx_head, rx_tail;
static int initialized, subscribed, advertise;

// Control writes are a byte stream: a lone token byte or pieces of a framed command.
static void received(const uint8_t *data, unsigned length) {
    for (unsigned i = 0; i < length; ++i) {
        uint16_t next = (uint16_t)((rx_head + 1) % RX_BYTES);
        if (next == rx_tail) return;
        rx_buffer[rx_head] = data[i];
        rx_head = next;
    }
}
static void event(void *packet) {
    hci_uart_pckt *header = packet;
    if (header->type != HCI_EVENT_PKT) return;
    hci_event_pckt *evt = (void *)header->data;
    if (evt->evt == EVT_DISCONN_COMPLETE) {
        subscribed = 0;
        rx_tail = rx_head;
        advertise = 1;
    } else if (evt->evt == EVT_VENDOR) {
        evt_blue_aci *vendor = (void *)evt->data;
        if (vendor->ecode != EVT_BLUE_GATT_ATTRIBUTE_MODIFIED) return;
        evt_gatt_attr_modified_IDB05A1 *write = (void *)vendor->data;
        if (write->attr_handle == control+1 && write->offset == 0)
            received(write->att_data, write->data_length);
        if (write->attr_handle == stream+2 && write->data_length == 2)
            subscribed = write->att_data[0] & 1;
    }
}

void radio_init(void) {
    hci_init(event, NULL);
    uint32_t uid = HAL_GetUIDw0() ^ HAL_GetUIDw1();
    uint32_t lot = HAL_GetUIDw2() ^ (HAL_GetUIDw1() >> 16);
    tBDAddr address = {uid, uid>>8, uid>>16, uid>>24, lot, (lot>>8) | 0xc0};
    uint16_t gap, name, appearance;
    uint8_t uuid[sizeof service_uuid];
    memcpy(uuid, service_uuid, sizeof uuid);
    if (hci_le_set_random_address(address) || aci_gatt_init() ||
        aci_gap_init_IDB05A1(GAP_PERIPHERAL_ROLE_IDB05A1, 0, 6, &gap, &name, &appearance) ||
        aci_gatt_update_char_value(gap, name, 0, 6, (uint8_t *)"MagPad") ||
        aci_gatt_add_serv(UUID_TYPE_128, uuid, PRIMARY_SERVICE, 8, &service)) goto failed;
    uuid[12] = 1;
    if (aci_gatt_add_char(service, UUID_TYPE_128, uuid, 20, CHAR_PROP_NOTIFY | CHAR_PROP_READ,
                          ATTR_PERMISSION_NONE, GATT_NOTIFY_ATTRIBUTE_WRITE, 16, 0, &stream)) goto failed;
    uuid[12] = 2;
    if (aci_gatt_add_char(service, UUID_TYPE_128, uuid, CONTROL_BYTES, CHAR_PROP_WRITE,
                          ATTR_PERMISSION_NONE, GATT_NOTIFY_ATTRIBUTE_WRITE, 16, 1, &control)) goto failed;
    uuid[12] = 3;
    if (aci_gatt_add_char(service, UUID_TYPE_128, uuid, STATUS_BYTES, CHAR_PROP_READ,
                          ATTR_PERMISSION_NONE, GATT_DONT_NOTIFY_EVENTS, 16, 0, &status)) goto failed;
    advertise = initialized = 1;
    board_print("MagPad BLE ready\r\n");
    return;
failed:
    board_print("ERROR BlueNRG init; UART available\r\n");
}

void radio_poll(void) {
    static uint32_t next_attempt;
    if (!initialized) return;
    magpad_hci_tick();
    hci_user_evt_proc();
    if (advertise && (int32_t)(HAL_GetTick()-next_attempt) >= 0) {
        const char name[] = {AD_TYPE_COMPLETE_LOCAL_NAME,'M','a','g','P','a','d'};
        advertise = aci_gap_set_discoverable(ADV_IND, 160, 240, STATIC_RANDOM_ADDR,
                    NO_WHITE_LIST_USE, sizeof name, name, 0, NULL, 12, 24) != 0;
        next_attempt = HAL_GetTick()+1000;
    }
}

int radio_getchar(void) {
    if (rx_tail == rx_head) return -1;
    uint8_t byte = rx_buffer[rx_tail];
    rx_tail = (uint16_t)((rx_tail + 1) % RX_BYTES);
    return byte;
}

void radio_set_status(const uint8_t *data, uint8_t length) {
    if (initialized && length <= STATUS_BYTES)
        aci_gatt_update_char_value(service, status, 0, length, (uint8_t *)data);
}

void radio_send(uint32_t seq, uint32_t tick, uint8_t token, uint8_t state,
                int16_t x, int16_t y, int16_t bx, int16_t by, int16_t bz) {
    // 20 bytes fit the default ATT MTU. Bit 7 on state marks unified raw Bx/By/Bz payload.
    static uint32_t tx_drops;
    if (!subscribed) return;
    uint8_t data[20] = {0};
    memcpy(data, &seq, 4);
    memcpy(data+4, &tick, 4);
    data[8] = token;
    data[9] = (uint8_t)((state & 0x07u) | 0x80u);
    memcpy(data+10, &x, 2);
    memcpy(data+12, &y, 2);
    memcpy(data+14, &bx, 2);
    memcpy(data+16, &by, 2);
    memcpy(data+18, &bz, 2);
    if (aci_gatt_update_char_value(service, stream, 0, sizeof data, data)) ++tx_drops;
}
