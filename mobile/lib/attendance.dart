import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'api.dart';

const _keys = MethodChannel('markora/attendance_key');
final _random = Random.secure();

String _uuid() {
  final bytes = List<int>.generate(16, (_) => _random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes
      .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
      .join();
  return [
    hex.substring(0, 8),
    hex.substring(8, 12),
    hex.substring(12, 16),
    hex.substring(16, 20),
    hex.substring(20),
  ].join('-');
}

String _issuedAt() {
  final now = DateTime.now().toUtc();
  return DateTime.fromMillisecondsSinceEpoch(
    now.millisecondsSinceEpoch,
    isUtc: true,
  ).toIso8601String();
}

String _humanStatus(Object? status) {
  if (status is! String) return 'Unavailable';
  final lower = status.toLowerCase().replaceAll('_', ' ');
  return lower.isEmpty ? '' : lower[0].toUpperCase() + lower.substring(1);
}

String? _localTime(Object? value) {
  if (value is! String) return null;
  final time = DateTime.tryParse(value)?.toLocal();
  if (time == null) return null;
  return '${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}';
}

class AttendancePanel extends StatefulWidget {
  const AttendancePanel({required this.userId, required this.token, super.key});
  final String userId;
  final String token;

  @override
  State<AttendancePanel> createState() => _AttendancePanelState();
}

class _AttendancePanelState extends State<AttendancePanel> {
  String? _localKey;
  String? _deviceId;
  String? _status;
  String? _message;
  Map<String, dynamic>? _today;
  Map<String, Object>? _retryPunch;
  bool _busy = true;
  bool _scanning = false;

  String get _keySlot => 'markora.attendance.key.${widget.userId}';
  String _deviceSlot(String keyId) => 'markora.attendance.device.$keyId';

  @override
  void initState() {
    super.initState();
    _perform(_refresh, initial: true);
  }

  Future<void> _refresh() async {
    _today = null;
    _status = null;
    _localKey = await storage.read(key: _keySlot);
    final key = _localKey;
    if (key == null ||
        await _keys.invokeMethod<bool>('exists', {'keyId': key}) != true) {
      if (key != null) await storage.delete(key: _keySlot);
      _localKey = null;
      _deviceId = null;
      return;
    }
    _deviceId = await storage.read(key: _deviceSlot(key));
    if (_deviceId == null) return;
    final device = await request(
      'devices/me?deviceId=$_deviceId',
      token: widget.token,
    );
    _status = device['status'] as String?;
    if (_status == 'APPROVED') {
      _today = await request('attendance/me/today', token: widget.token);
    }
  }

  Future<void> _enroll() async {
    if (_status == 'REVOKED' && _localKey != null) {
      await storage.delete(key: _deviceSlot(_localKey!));
      await storage.delete(key: _keySlot);
      _localKey = null;
    }
    final keyId = _localKey ?? _uuid();
    await storage.write(key: _keySlot, value: keyId);
    _localKey = keyId;
    final publicKey = await _keys.invokeMethod<String>('publicKey', {
      'keyId': keyId,
    });
    final device = await request(
      'devices/enroll',
      token: widget.token,
      body: {'publicKey': publicKey!, 'deviceLabel': 'Markora Android'},
    );
    await storage.write(
      key: _deviceSlot(keyId),
      value: device['deviceId'] as String,
    );
    await _refresh();
  }

  Future<void> _perform(
    Future<void> Function() action, {
    bool initial = false,
  }) async {
    if (!initial && _busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await action();
    } on ApiException catch (error) {
      _message = error.message;
    } on PlatformException catch (error) {
      _message =
          error.message ?? 'Could not access the camera or attendance key.';
    } catch (_) {
      _message = 'Could not reach attendance. Try again when you’re online.';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _scan(String action, String date) async {
    if (_scanning || _busy) return;
    _scanning = true;
    String? qr;
    try {
      qr = await Navigator.of(
        context,
      ).push<String>(MaterialPageRoute(builder: (_) => const _ScanQr()));
    } finally {
      _scanning = false;
    }
    if (qr == null || !mounted) return;
    final scannedToken = qr;
    await _perform(() async {
      final device = _deviceId!;
      final requestId = _uuid();
      final timestamp = _issuedAt();
      final bytes = Uint8List.fromList(
        utf8.encode(
          [
            'v1',
            device,
            requestId,
            action,
            date,
            scannedToken,
            timestamp,
          ].join('\n'),
        ),
      );
      final signature = await _keys.invokeMethod<String>('sign', {
        'keyId': _localKey!,
        'message': bytes,
      });
      _retryPunch = {
        'deviceId': device,
        'requestId': requestId,
        'action': action,
        'workDate': date,
        'qrToken': scannedToken,
        'issuedAt': timestamp,
        'signature': signature!,
      };
      await _submitPunch();
    });
  }

  Future<void> _submitPunch() async {
    final punch = _retryPunch!;
    try {
      final response = await request(
        'attendance/punch',
        token: widget.token,
        body: punch,
      );
      _retryPunch = null;
      final action = punch['action'] == 'IN' ? 'Check-in' : 'Check-out';
      final time = _localTime(
        response[punch['action'] == 'IN' ? 'checkIn' : 'checkOut'],
      );
      final result = time == null
          ? '$action recorded.'
          : '$action recorded at $time.';
      try {
        await _refresh();
        _message = result;
      } catch (_) {
        _message = '$result Refresh attendance to see the latest status.';
      }
    } on ApiException catch (error) {
      _retryPunch = null;
      if (error.code == 'ATTENDANCE_DATE_CHANGED' ||
          error.code == 'DEVICE_NOT_APPROVED') {
        try {
          await _refresh();
        } catch (_) {}
      }
      rethrow;
    } catch (_) {
      _message =
          'No confirmation received. Retry the same scan before starting another.';
    }
  }

  @override
  Widget build(BuildContext context) {
    final actions = (_today?['actionWorkDates'] as Map<String, dynamic>?) ?? {};
    final checkIn = _localTime(_today?['checkIn']);
    final checkOut = _localTime(_today?['checkOut']);
    final blockedReason = _today?['blockedReason'];
    return Padding(
      padding: const EdgeInsets.only(top: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Attendance', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          if (_busy)
            const LinearProgressIndicator(semanticsLabel: 'Loading attendance'),
          if (_message != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Semantics(liveRegion: true, child: Text(_message!)),
            ),
          if (_retryPunch != null)
            OutlinedButton(
              onPressed: _busy ? null : () => _perform(_submitPunch),
              child: const Text('Retry scan'),
            )
          else if (_status == 'APPROVED') ...[
            if (_today != null) ...[
              Text(
                '${_today!['workDate']} · ${_humanStatus(_today!['status'])}',
              ),
              if (checkIn != null || checkOut != null)
                Text('In: ${checkIn ?? '—'}   Out: ${checkOut ?? '—'}'),
              if (blockedReason is String)
                Text(
                  blockedReason == 'PREVIOUS_CHECKOUT_UNRESOLVED'
                      ? 'Ask your administrator to resolve your missing check-out.'
                      : 'Check-in: ${_humanStatus(blockedReason)}',
                ),
            ],
            for (final action in ['IN', 'OUT'])
              if (actions[action] is String)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: FilledButton(
                    onPressed: _busy
                        ? null
                        : () => _scan(action, actions[action] as String),
                    child: Text(
                      action == 'IN' ? 'Scan to check in' : 'Scan to check out',
                    ),
                  ),
                ),
          ] else if (_status == 'PENDING')
            const Text('Waiting for your administrator to approve this phone.')
          else if (!_busy)
            OutlinedButton(
              onPressed: () => _perform(_enroll),
              child: Text(
                _status == 'REVOKED'
                    ? 'Register a replacement device'
                    : 'Register this device',
              ),
            ),
          TextButton(
            onPressed: _busy ? null : () => _perform(_refresh),
            child: const Text('Refresh attendance'),
          ),
          TextButton(
            onPressed: _busy
                ? null
                : () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => _History(token: widget.token),
                    ),
                  ),
            child: const Text('Attendance history'),
          ),
        ],
      ),
    );
  }
}

class _ScanQr extends StatefulWidget {
  const _ScanQr();
  @override
  State<_ScanQr> createState() => _ScanQrState();
}

class _ScanQrState extends State<_ScanQr> {
  final _camera = MobileScannerController(formats: [BarcodeFormat.qrCode]);
  bool _read = false;
  @override
  void dispose() {
    _camera.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Scan outlet QR')),
    body: MobileScanner(
      controller: _camera,
      errorBuilder: (_, _) => const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'Camera unavailable. Allow camera access in Android settings and try again.',
          ),
        ),
      ),
      onDetect: (capture) {
        if (_read) return;
        for (final barcode in capture.barcodes) {
          final value = barcode.rawValue;
          if (value != null && value.isNotEmpty) {
            _read = true;
            Navigator.of(context).pop(value);
            return;
          }
        }
      },
    ),
  );
}

class _History extends StatefulWidget {
  const _History({required this.token});
  final String token;
  @override
  State<_History> createState() => _HistoryState();
}

class _HistoryState extends State<_History> {
  int _page = 1;
  late Future<Map<String, dynamic>> _records;
  @override
  void initState() {
    super.initState();
    _records = _load();
  }

  Future<Map<String, dynamic>> _load() => request(
    'attendance/me/history?page=$_page&pageSize=25',
    token: widget.token,
  );
  void _show(int page) => setState(() {
    _page = page;
    _records = _load();
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Attendance history')),
    body: FutureBuilder<Map<String, dynamic>>(
      future: _records,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.hasError) {
          return Center(
            child: OutlinedButton(
              onPressed: () => _show(_page),
              child: const Text('Could not load history. Retry'),
            ),
          );
        }
        final data = snapshot.data!;
        final items = data['items'] as List;
        if (items.isEmpty) {
          return const Center(child: Text('No attendance recorded yet.'));
        }
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            for (final row in items)
              ListTile(
                title: Text(row['workDate'] as String),
                subtitle: Text(
                  '${_humanStatus(row['status'])} · In: ${_localTime(row['checkIn']) ?? '—'} · Out: ${_localTime(row['checkOut']) ?? '—'}',
                ),
              ),
            Wrap(
              spacing: 8,
              children: [
                OutlinedButton(
                  onPressed: _page > 1 ? () => _show(_page - 1) : null,
                  child: const Text('Previous'),
                ),
                OutlinedButton(
                  onPressed: _page * 25 < (data['total'] as num)
                      ? () => _show(_page + 1)
                      : null,
                  child: const Text('Next'),
                ),
              ],
            ),
          ],
        );
      },
    ),
  );
}
