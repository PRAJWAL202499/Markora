# Fingerprint enrollment and bindings

## From a real fingerprint to an employee mapping

The actual **R307** enrolls and matches templates locally. The integration sends sensor slot and metadata, with no image or template transfer. The firmware owns board-specific power, UART and sensor-library configuration. Verify actual board/sensor manuals and bench compatibility. Capture personal data only through the owner's authorized enrollment procedure.

A local match returns a **slot**. Its application identity is the tuple **terminal ID + sensor epoch + slot + binding revision**. The saving service resolves that tuple against the server's own binding and membership data. A slot number can be reused and the same number on a different terminal is a different identity. Client event fields contain no employee ID override.

1. Use authenticated **GET /hardware/config** to learn **sensor_epoch** and **config_version**. Use **GET /hardware/bindings** to obtain **sensor_epoch**, **bindings_version** and its active current-epoch **items**. Each binding includes **id**, **device_id**, **slot**, **sensor_epoch**, **revision**, **employee_id**, **active**, **valid_from**, **valid_until**. Initial epoch and exact slot ranges must come from config, binding and actual sensor support. Revisions are allocated by the server for the terminal.
2. After authorized local fingerprint enrollment, the admin opens **Terminals → Sensor bindings → Bind employee**, selects the active employee in that outlet, enters the slot and a reason. It calls **PUT /admin/hardware/{hwDeviceId}/bindings/{slot}** with **employee_id**, **sensor_epoch**, and **reason**. On success the server assigns a new revision. The admin can **Revoke binding** with the currently expected revision. That ends the binding interval and frees the slot for an authorized reassignment.
3. Fetch the updated map. Confirm terminal ID/epoch, match the slot to the active binding and ask the employee to choose IN or OUT. Take a snapshot of the epoch, slot and revision along with the capture. Preserve this snapshot across any later cache refresh. The API can reject stale online binding or route offline facts from a former mapping to review.

If the cache is missing or ambiguous, flag the mapping problem for the operator. Use only real capture metadata and a known binding revision if sending the item. The event schema requires those fields, and the terminal must never invent a current employee mapping to fill them.

## Physical reset, re-enrollment and pending observations

The owner first authorizes and confirms the actual sensor wipe or replacement. A super administrator records it through **Sensor reset**. The payload has **expected_sensor_epoch**, **confirm_physical_reset:true**, and **reason**. The API increments the epoch and config version and ends old bindings. The API call records a fact about the physical reset. The operator still performs the wipe separately.

Re-enroll and rebind using the new epoch and new revisions. Test that an old slot/revision cannot accept a fresh online attendance action, even if the numeric slot was reused. Keep any earlier queued observation's identity and capture facts unchanged. Old OFFLINE observations can be reviewed from the historical association or an unknown one. The server does not substitute the slot's new owner. Retain the original ingestion receipt when a later review changes disposition. [Operator routes](API_REFERENCE.md#operator-only-routes) · [Offline and delayed events](OFFLINE_AND_BATCH_SYNC.md)
