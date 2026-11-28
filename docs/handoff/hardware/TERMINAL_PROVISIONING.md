# Terminal provisioning, key rotation and heartbeat

## Register and hand over the credential

1. A FULL MFA **super administrator** opens Markora's **Terminals** page, chooses **Provision terminal**, selects the active test outlet, enters a label and confirms **Provision**. The UI issues **POST /super/hardware** with **id**, **outlet_id** and **label**. The ID is a lowercase terminal UUID. HTTP 201 returns **device** metadata and **secret_base64url** once.
2. Use a private local provisioning channel controlled by the owner and firmware operator. The terminal needs its **device.id**, **device.key_id**, the exact API base and its **secret_base64url**. Base64url-decode the secret to **32 raw bytes**. Protect the secret at rest and during handling. Store it per terminal in protected device storage, never in sources, documentation, firmware image defaults, serial output, tickets or logs. Sign with that terminal's key only. Keep public fixture material out of real provisioning.
3. Establish the terminal's trusted clock before authenticated config. Validate the HTTPS certificate chain and hostname. Confirm signed **GET /hardware/config** returns the terminal and outlet IDs you expect. Fetch **GET /hardware/bindings**, validate the current epoch and version, then enable capture. The terminal never needs an admin token or database credential.

An uncertain provisioning response cannot redisplay its show-once secret. The owner should inspect the registered row and key metadata first, then deliberately rotate or replace the affected credential. Do not repeat a show-once write automatically. [Admin API details](API_REFERENCE.md#operator-only-routes)

## Rotate or revoke

A super administrator uses **Rotate key** with an audit reason. **POST /super/hardware/{hwDeviceId}/rotate-key** returns **device_id**, **key_id**, **secret_base64url** and **old_key_expires_at**. Existing eligible keys are shortened to **at most 24 hours** of overlap. A later rotation never extends an earlier expiry. Deliver the new secret through the same protected channel, install key ID and bytes together, then confirm a signed config/heartbeat. Preserve pending event items as they were captured. The new transport signature can use the new key for that same terminal.

**GET /super/hardware/{hwDeviceId}/keys** lists key IDs, issue, expiry and revocation times. Listings omit secret bytes. **POST /super/hardware/{hwDeviceId}/revoke** disables terminal access, all its current keys and its active bindings. A device may receive **403 TERMINAL_REVOKED**. Stop sending and preserve pending facts for owner-directed recovery. A newly provisioned terminal has a different identity. Do not attach old terminal observations to it automatically.

## Maintain time and heartbeat

- Obtain trustworthy UTC with the approved device time source. A signed request requires upload time within **±120 seconds** of the server, even when uploading an older offline observation. After authenticated config or heartbeat, compare returned **server_time** with your UTC estimate. Never change original capture timestamps in the queue. An authenticated response can help calibrate future requests.
- Schedule **POST /hardware/heartbeat** about every **300 seconds** as reported by config. Send **firmware_version**, **queue_depth**, **sensor_epoch**, **time_quality**, **last_sync_at** and **uptime_seconds** with new request proof. Result **server_time**, **config_version** helps detect a newer config/binding map. Use bounded backoff when unavailable.
- A stale sensor epoch can return **409 STALE_BINDING**. Refresh config and bindings before future captures, keeping the original mapping on queued items. Heartbeat updates terminal liveness and queue diagnostics. It does not accept an attendance event.

[HMAC, upload clock and nonce](HMAC_AND_NONCE.md) · [Binding lifecycle](FINGERPRINT_BINDINGS.md)
