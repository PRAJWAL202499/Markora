import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Logger } from 'pino';
import { uuidSchema, bindingSchema, type HwEvent, type HwAck, type HwChallenge, hwHeartbeatSchema } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { randomToken } from '../../security/crypto.js';
import { AuthService } from '../auth/service.js';
import { attendanceGate, bindingFailure, checkChallengeAge, checkState, consume, employeeMembership, lockChallenge, lockState, outbox, serverNow, transition } from '../attendance/engine.js';
import { bodyHash, canonicalJson, hardwareMessage, verifyHmac } from '../attendance/signing.js';

export type TerminalAuth = { deviceId: string; keyId: string };
type TerminalRow = { id: string; outlet_id: string; status: string; sensor_epoch: string; config_version: string; outlet_active: boolean };
type BindingRow = { id: string; device_id: string; slot: string; sensor_epoch: string; revision: string; employee_id: string; active: boolean; valid_from: Date; valid_until: Date | null };
type HardwareRecord = { id: string; event_id: string; sequence: string; payload_hash: string; canonical_payload: string; observation: HwEvent; ingestion_ack: HwAck; ingestion_disposition: string; attendance_event_id: string | null };
export class TerminalService {
  constructor(readonly auth: AuthService, private readonly logger?: Logger) {}
  async authenticate(headers: { deviceId: string | undefined; keyId: string | undefined; timestamp: string | undefined; nonce: string | undefined; signature: string | undefined }, method: string, path: string, bytes: Buffer): Promise<TerminalAuth> {
    const { deviceId, keyId, timestamp, nonce, signature } = headers;
    if (!uuidSchema.safeParse(deviceId).success || !keyId || !/^[a-z0-9_-]{1,64}$/.test(keyId) || !timestamp || !/^(0|[1-9][0-9]{0,12})$/.test(timestamp) || !nonce || !/^[0-9a-f]{32}$/.test(nonce)) {
      throw new HttpError(401, 'AUTH_REQUIRED', 'Supply all terminal authentication headers.');
    }
    const identity = { deviceId: deviceId!, keyId };
    await this.auth.database.transaction(async client => {
      await attendanceGate(client);
      await this.current(client, identity);
      const now = await serverNow(client);
      if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > 120) throw new HttpError(401, 'HW_TIMESTAMP_INVALID', 'Use the current upload timestamp.');
      const key = (await client.query<{ secret_encrypted: string }>('SELECT secret_encrypted FROM attendance_private.hw_keys WHERE device_id=$1 AND key_id=$2 AND issued_at<=$3 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$3)', [identity.deviceId, keyId, now])).rows[0];
      if (!key) throw new HttpError(401, 'AUTH_REQUIRED', 'The terminal key is unavailable.');
      const secret = Buffer.from(this.auth.security.unseal(key.secret_encrypted, 'hardware:' + identity.deviceId + ':' + keyId), 'base64url');
      verifyHmac(secret, hardwareMessage(method, path, identity.deviceId, keyId, timestamp, nonce, bytes), signature);
      await client.query('DELETE FROM attendance_private.hw_nonces WHERE device_id=$1 AND expires_at<=$2', [identity.deviceId, now]);
      const reserved = await client.query('INSERT INTO attendance_private.hw_nonces (device_id,nonce,expires_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [identity.deviceId, nonce, new Date(now.getTime() + 300000)]);
      if (reserved.rowCount !== 1) throw new HttpError(401, 'HW_NONCE_REPLAY', 'Use a fresh nonce for each transport attempt.');
    });
    return identity;
  }
  private async current(client: PoolClient, identity: TerminalAuth): Promise<TerminalRow> {
    const device = (await client.query<TerminalRow>('SELECT d.*,o.active AS outlet_active FROM attendance_private.hw_devices d JOIN attendance_private.outlets o ON o.id=d.outlet_id WHERE d.id=$1 FOR UPDATE OF d', [identity.deviceId])).rows[0];
    if (!device || device.status !== 'ACTIVE' || !device.outlet_active) throw new HttpError(403, 'TERMINAL_REVOKED', 'The terminal or its outlet is unavailable.');
    const now = await serverNow(client);
    const key = await client.query('SELECT key_id FROM attendance_private.hw_keys WHERE device_id=$1 AND key_id=$2 AND issued_at<=$3 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>$3)', [device.id, identity.keyId, now]);
    if (!key.rowCount) throw new HttpError(401, 'AUTH_REQUIRED', 'The terminal key is unavailable.');
    return device;
  }
  private run<T>(identity: TerminalAuth, operation: (client: PoolClient, device: TerminalRow) => Promise<T>): Promise<T> {
    return this.auth.database.transaction(async client => {
      await attendanceGate(client);
      return operation(client, await this.current(client, identity));
    });
  }
  config(identity: TerminalAuth) {
    return this.run(identity, async (client, device) => ({ device_id: device.id, outlet_id: device.outlet_id, config_version: Number(device.config_version),
      sensor_epoch: Number(device.sensor_epoch), server_time: (await serverNow(client)).toISOString(), max_batch_size: 50, heartbeat_seconds: 300,
      offline_policy: 'REVIEW_ALL', online_capture_max_age_seconds: 15, minimum_queue_capacity: 2000 }));
  }
  bindings(identity: TerminalAuth) {
    return this.run(identity, async (client, device) => ({ sensor_epoch: Number(device.sensor_epoch), bindings_version: Number(device.config_version),
      items: (await client.query<BindingRow>('SELECT * FROM attendance_private.fingerprint_bindings WHERE device_id=$1 AND active AND sensor_epoch=$2 ORDER BY slot', [device.id, device.sensor_epoch])).rows.map(bindingView) }));
  }
  challenge(identity: TerminalAuth, input: HwChallenge) {
    return this.run(identity, async (client, device) => {
      const existing = (await client.query<HardwareRecord>('SELECT * FROM attendance_private.hw_events WHERE device_id=$1 AND event_id=$2', [device.id, input.event_id])).rows[0];
      if (existing) throw new HttpError(409, 'EVENT_ALREADY_RECORDED', 'Read the stored event acknowledgment instead.', false, { ingestion: existing.ingestion_ack });
      const archived=(await client.query<{ingestion_ack:HwAck}>('SELECT ingestion_ack FROM attendance_private.hw_event_tombstones WHERE device_id=$1 AND event_id=$2',[device.id,input.event_id])).rows[0];
      if(archived)throw new HttpError(409,'EVENT_ALREADY_RECORDED','Read the stored event acknowledgment instead.',false,{ingestion:archived.ingestion_ack});
      const binding = await lookupBinding(client, device.id, input);
      if (!binding || !binding.active || Number(device.sensor_epoch) !== input.sensor_epoch) throw staleBinding();
      await employeeMembership(client, binding.employee_id, device.outlet_id);
      const state = await lockState(client, binding.employee_id);
      checkState(state, input.intent, Number(state.version));
      const now = await serverNow(client), id = randomUUID(), nonce = randomToken(), expires = new Date(now.getTime() + 60000);
      await client.query('INSERT INTO attendance_private.attendance_challenges (id,employee_id,outlet_id,hw_device_id,hw_event_id,binding_id,intent,expected_state_version,nonce,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [id, binding.employee_id, device.outlet_id, device.id, input.event_id, binding.id, input.intent, state.version, nonce, expires]);
      return { challenge_id: id, nonce, expires_at: expires.toISOString(), server_time: now.toISOString(), expected_state_version: Number(state.version), state: state.state };
    });
  }
  async batch(identity: TerminalAuth, events: HwEvent[], requestId: string) {
    // Whole-batch structural validation/canonicalization precedes all item commits.
    const payloads = events.map(event => canonicalJson(event));
    const acks: HwAck[] = [];
    for (let i = 0; i < events.length; i++) {
      const event = events[i]!;
      try { acks.push(await this.ingest(identity, event, payloads[i]!, requestId)); }
      catch (error) {
        if (error instanceof HttpError) acks.push(unacknowledged(event, error.code, error.retryable || error.status >= 500));
        else {
          this.logger?.error({ err: error, request_id: requestId }, 'hardware_item_transaction_failed');
          acks.push(unacknowledged(event, 'DEPENDENCY_UNAVAILABLE', true));
        }
      }
    }
    return { acks, server_time: new Date().toISOString() };
  }
  private ingest(identity: TerminalAuth, event: HwEvent, canonical: string, requestId: string): Promise<HwAck> {
    return this.run(identity, async (client, device) => {
      const hash = bodyHash(canonical);
      const existing = (await client.query<HardwareRecord>('SELECT * FROM attendance_private.hw_events WHERE device_id=$1 AND event_id=$2', [device.id, event.event_id])).rows[0];
      if (existing) return existing.payload_hash === hash && existing.canonical_payload === canonical ? existing.ingestion_ack : unacknowledged(event, 'IDEMPOTENCY_CONFLICT', false);
      const archived=(await client.query<{payload_hash:string;ingestion_ack:HwAck}>('SELECT payload_hash,ingestion_ack FROM attendance_private.hw_event_tombstones WHERE device_id=$1 AND event_id=$2',[device.id,event.event_id])).rows[0];
      if(archived)return archived.payload_hash===hash?archived.ingestion_ack:unacknowledged(event,'IDEMPOTENCY_CONFLICT',false);
      if((await client.query('SELECT id FROM attendance_private.hw_event_tombstones WHERE device_id=$1 AND sequence=$2',[device.id,event.sequence])).rowCount)return unacknowledged(event,'SEQUENCE_CONFLICT',false);
      if ((await client.query('SELECT id FROM attendance_private.hw_events WHERE device_id=$1 AND sequence=$2', [device.id, event.sequence])).rowCount) return unacknowledged(event, 'SEQUENCE_CONFLICT', false);
      const binding = await lookupBinding(client, device.id, event);
      const now = await serverNow(client);
      let disposition: 'ACCEPTED' | 'REQUIRES_REVIEW' | 'REJECTED' = 'REQUIRES_REVIEW', code = 'OFFLINE_REVIEW_REQUIRED';
      let accepted: Awaited<ReturnType<typeof transition>> | undefined;
      let challenge: Awaited<ReturnType<typeof lockChallenge>> = null;
      if (event.supersedes_event_id) {
        const previous = (await client.query<HardwareRecord>('SELECT * FROM attendance_private.hw_events WHERE device_id=$1 AND event_id=$2', [device.id, event.supersedes_event_id])).rows[0];
        const sameCapture = previous && ['slot', 'sensor_epoch', 'binding_revision', 'intent', 'captured_at', 'time_quality', 'last_sync_at', 'boot_id', 'monotonic_ms'].every(key =>
          previous.observation[key as keyof HwEvent] === event[key as keyof HwEvent]);
        if (event.capture_mode !== 'OFFLINE' || !previous || previous.ingestion_disposition !== 'REJECTED' || !sameCapture) {
          disposition = 'REJECTED'; code = 'SUPERSESSION_CONFLICT';
        }
      }
      if (disposition !== 'REJECTED' && event.capture_mode === 'ONLINE') {
        try {
          if (!binding || !binding.active || Number(device.sensor_epoch) !== event.sensor_epoch) throw staleBinding();
          if (event.captured_at && new Date(event.captured_at) < binding.valid_from) throw staleBinding();
          const membership = await employeeMembership(client, binding.employee_id, device.outlet_id);
          const state = await lockState(client, binding.employee_id);
          challenge = await lockChallenge(client, event.challenge_id);
          if (!challenge || challenge.hw_device_id !== device.id || challenge.hw_event_id !== event.event_id || challenge.binding_id !== binding.id ||
            challenge.employee_id !== binding.employee_id || challenge.outlet_id !== device.outlet_id || challenge.intent !== event.intent ||
            Number(challenge.expected_state_version) !== event.expected_state_version || challenge.app_device_id !== null) throw bindingFailure();
          const decisionTime = await serverNow(client);
          checkChallengeAge(challenge, decisionTime);
          const age = event.captured_at ? decisionTime.getTime() - Date.parse(event.captured_at) : Infinity;
          const lastSync = event.last_sync_at ? Date.parse(event.last_sync_at) : Infinity;
          const outOfOrder = (await client.query('SELECT id FROM attendance_private.hw_events WHERE device_id=$1 AND sequence>$2 LIMIT 1', [device.id, event.sequence])).rowCount;
          if (age < 0 || age > 15000 || event.time_quality === 'UNKNOWN' || lastSync > Date.parse(event.captured_at ?? '') || outOfOrder) {
            code = outOfOrder ? 'OUT_OF_ORDER_REVIEW_REQUIRED' : 'CAPTURE_REVIEW_REQUIRED';
          } else {
            checkState(state, event.intent, event.expected_state_version);
            accepted = await transition(client, state, { employeeId: binding.employee_id, outletId: device.outlet_id, membershipId: membership.id,
              intent: event.intent, expected: event.expected_state_version, source: 'HW', hwDeviceId: device.id, hwEventId: event.event_id, bindingId: binding.id,
              capturedAt: event.captured_at, requestHash: hash, requestId, now: decisionTime });
            disposition = 'ACCEPTED'; code = 'ACCEPTED';
          }
        } catch (error) {
          if (!(error instanceof HttpError) || error.status >= 500) throw error;
          disposition = 'REJECTED'; code = error.code;
        }
      } else if (disposition !== 'REJECTED') {
        const captureTime = event.captured_at ? new Date(event.captured_at) : null;
        if (!binding || !captureTime || captureTime < binding.valid_from || (binding.valid_until && captureTime >= binding.valid_until) || !binding.active || Number(device.sensor_epoch) !== event.sensor_epoch) code = 'STALE_BINDING_REVIEW_REQUIRED';
      }
      // Only consume a correctly bound challenge. Unrelated IDs cannot burn it.
      if (challenge && challenge.hw_device_id === device.id && challenge.hw_event_id === event.event_id && challenge.binding_id === binding?.id &&
        challenge.intent === event.intent && event.capture_mode === 'ONLINE' && Number(challenge.expected_state_version) === event.expected_state_version) await consume(client, challenge, now);
      const receiptId = randomUUID();
      const ack: HwAck = { event_id: event.event_id, sequence: event.sequence, acknowledged: true, disposition, receipt_id: receiptId,
        code, retryable: false, state: accepted?.state ?? null, state_version: accepted?.state_version ?? null };
      await client.query('INSERT INTO attendance_private.hw_events (id,device_id,event_id,sequence,outlet_id,binding_id,suggested_employee_id,observation,canonical_payload,payload_hash,received_at,ingestion_disposition,ingestion_ack,attendance_event_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
        [receiptId, device.id, event.event_id, event.sequence, device.outlet_id, binding?.id ?? null, binding?.employee_id ?? null, JSON.stringify(event), canonical, hash, now, disposition, JSON.stringify(ack), accepted?.event_id ?? null]);
      if (disposition === 'REQUIRES_REVIEW') {
        const reviewId = randomUUID();
        await client.query('INSERT INTO attendance_private.review_items (id,hw_event_id,employee_id,outlet_id,cause) VALUES ($1,$2,$3,$4,$5)', [reviewId, receiptId, binding?.employee_id ?? null, device.outlet_id, code]);
        await outbox(client, 'HARDWARE_REVIEW_REQUIRED', receiptId, { review_id: reviewId, outlet_id: device.outlet_id });
      }
      await audit(client, { actorType: 'SYSTEM', action: 'HARDWARE_OBSERVATION_RECORDED', targetId: receiptId, outletId: device.outlet_id,
        metadata: { disposition, sequence: event.sequence, terminal_id: device.id }, requestId });
      return ack;
    });
  }
  status(identity: TerminalAuth, eventId: string) {
    return this.run(identity, async (client, device) => {
      const row = (await client.query<HardwareRecord>('SELECT * FROM attendance_private.hw_events WHERE device_id=$1 AND event_id=$2', [device.id, eventId])).rows[0];
      if (!row) {
        const archived=(await client.query<{event_id:string;sequence:string;ingestion_ack:HwAck;current_disposition:string;attendance_event_id:string|null}>('SELECT * FROM attendance_private.hw_event_tombstones WHERE device_id=$1 AND event_id=$2',[device.id,eventId])).rows[0];
        if(!archived)throw new HttpError(404,'RESOURCE_NOT_FOUND','The event was not found.');
        return {event_id:archived.event_id,sequence:Number(archived.sequence),ingestion:archived.ingestion_ack,current_disposition:archived.current_disposition,attendance_event_id:archived.attendance_event_id,review_id:null};
      }
      const decision = (await client.query<{ disposition: string; attendance_event_id: string | null }>('SELECT disposition,attendance_event_id FROM attendance_private.hw_event_decisions WHERE hw_event_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1', [row.id])).rows[0];
      const review = (await client.query<{ id: string }>('SELECT id FROM attendance_private.review_items WHERE hw_event_id=$1', [row.id])).rows[0];
      return { event_id: row.event_id, sequence: Number(row.sequence), ingestion: row.ingestion_ack, current_disposition: decision?.disposition ?? row.ingestion_disposition,
        attendance_event_id: decision?.attendance_event_id ?? row.attendance_event_id, review_id: review?.id ?? null };
    });
  }
  heartbeat(identity: TerminalAuth, input: z.infer<typeof hwHeartbeatSchema>) {
    return this.run(identity, async (client, device) => {
      if (input.sensor_epoch !== Number(device.sensor_epoch)) throw staleBinding();
      await client.query('UPDATE attendance_private.hw_devices SET last_seen=clock_timestamp(),firmware_version=$2,queue_depth=$3,time_quality=$4,last_sync_at=$5,uptime_seconds=$6 WHERE id=$1',
        [device.id, input.firmware_version, input.queue_depth, input.time_quality, input.last_sync_at, input.uptime_seconds]);
      return { server_time: (await serverNow(client)).toISOString(), config_version: Number(device.config_version) };
    });
  }
}
async function lookupBinding(client: PoolClient, deviceId: string, input: HwChallenge): Promise<BindingRow | null> {
  return (await client.query<BindingRow>('SELECT * FROM attendance_private.fingerprint_bindings WHERE device_id=$1 AND slot=$2 AND sensor_epoch=$3 AND revision=$4', [deviceId, input.slot, input.sensor_epoch, input.binding_revision])).rows[0] ?? null;
}
function bindingView(row: BindingRow) {
  return bindingSchema.parse({ id: row.id, device_id: row.device_id, slot: Number(row.slot), sensor_epoch: Number(row.sensor_epoch), revision: Number(row.revision),
    employee_id: row.employee_id, active: row.active, valid_from: row.valid_from.toISOString(), valid_until: row.valid_until?.toISOString() ?? null });
}
function staleBinding() { return new HttpError(409, 'STALE_BINDING', 'Refresh the terminal sensor epoch and binding revision.'); }
function unacknowledged(event: HwEvent, code: string, retryable: boolean): HwAck {
  return { event_id: event.event_id, sequence: event.sequence, acknowledged: false, disposition: 'UNACKNOWLEDGED', receipt_id: null, code, retryable, state: null, state_version: null };
}
