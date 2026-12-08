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
  const AttendancePanel({
    required this.userId,
    required this.username,
    required this.token,
    this.sessionMessage,
    super.key,
  });
  final String userId;
  final String username;
  final String token;
  final String? sessionMessage;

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
  late Future<Map<String, dynamic>> _recent;

  String get _keySlot => 'markora.attendance.key.${widget.userId}';
  String _deviceSlot(String keyId) => 'markora.attendance.device.$keyId';

  @override
  void initState() {
    super.initState();
    _recent = _loadRecent();
    _perform(_refresh, initial: true);
  }

  Future<Map<String, dynamic>> _loadRecent() =>
      request('attendance/me/history?page=1&pageSize=3', token: widget.token);

  Future<void> _refreshAttendance() async {
    _recent = _loadRecent();
    await Future.wait<void>([_refresh(), _recent.then<void>((_) {})]);
    _message = 'Attendance refreshed.';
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
        if (mounted) setState(() => _recent = _loadRecent());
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

  void _openHistory() => Navigator.of(
    context,
  ).push(MaterialPageRoute(builder: (_) => _History(token: widget.token)));

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final actions = (_today?['actionWorkDates'] as Map<String, dynamic>?) ?? {};
    final blockedReason = _today?['blockedReason'];
    final status = _today?['status'];
    final statusTitle = status != null
        ? _humanStatus(status)
        : switch (_status) {
            'PENDING' => 'Approval pending',
            'REVOKED' => 'Device revoked',
            'APPROVED' => 'Attendance unavailable',
            _ => _busy ? 'Checking device…' : 'Device setup required',
          };
    final workDate = _today?['workDate'];
    final date = workDate is String ? DateTime.tryParse(workDate) : null;
    final message = _message ?? widget.sessionMessage;

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 22, 16, 30),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 600),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Welcome back', style: theme.textTheme.bodyMedium),
              const SizedBox(height: 4),
              Text(
                widget.username,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 18),
              _StatusBanner(
                status: statusTitle,
                date: date,
                complete:
                    status == 'CHECKED_IN' ||
                    status == 'PRESENT' ||
                    status == 'HOLIDAY_WORKED',
              ),
              if (_busy)
                const LinearProgressIndicator(
                  semanticsLabel: 'Loading attendance',
                ),
              const SizedBox(height: 14),
              _AttendanceSection(
                icon: Icons.calendar_today_outlined,
                title: 'Today’s attendance',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: _PunchTime(
                            icon: Icons.north_east_rounded,
                            label: 'Check-in',
                            value: _today?['checkIn'],
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: _PunchTime(
                            icon: Icons.logout_rounded,
                            label: 'Check-out',
                            value: _today?['checkOut'],
                          ),
                        ),
                      ],
                    ),
                    if (_status == 'PENDING')
                      const _AttendanceNote(
                        'Waiting for your administrator to approve this phone.',
                      ),
                    if (blockedReason is String &&
                        blockedReason != 'DUPLICATE_PUNCH')
                      _AttendanceNote(
                        blockedReason == 'PREVIOUS_CHECKOUT_UNRESOLVED'
                            ? 'Ask your administrator to resolve your missing check-out.'
                            : 'Check-in: ${_humanStatus(blockedReason)}',
                      ),
                    if (message != null) _AttendanceNote(message),
                    if (_retryPunch != null)
                      _AttendanceAction(
                        onPressed: _busy ? null : () => _perform(_submitPunch),
                        label: 'Retry scan',
                      )
                    else if (_status == 'APPROVED') ...[
                      for (final action in ['IN', 'OUT'])
                        if (actions[action] is String)
                          _AttendanceAction(
                            onPressed: _busy
                                ? null
                                : () =>
                                      _scan(action, actions[action] as String),
                            label: action == 'IN'
                                ? 'Scan to check in'
                                : 'Scan to check out',
                          ),
                    ] else if (_status != 'PENDING' && !_busy)
                      _AttendanceAction(
                        onPressed: () => _perform(_enroll),
                        label: _status == 'REVOKED'
                            ? 'Register a replacement device'
                            : 'Register this device',
                        icon: Icons.phone_android_outlined,
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: _busy ? null : () => _perform(_refreshAttendance),
                  icon: const Icon(Icons.refresh_rounded),
                  label: const Text('Refresh attendance'),
                ),
              ),
              const SizedBox(height: 12),
              _AttendanceSection(
                icon: Icons.schedule_rounded,
                title: 'Recent attendance',
                action: TextButton(
                  onPressed: _openHistory,
                  child: const Text(
                    'View all',
                    semanticsLabel: 'View attendance history',
                  ),
                ),
                child: FutureBuilder<Map<String, dynamic>>(
                  future: _recent,
                  builder: (context, snapshot) {
                    if (snapshot.connectionState != ConnectionState.done) {
                      return const Text('Loading recent attendance…');
                    }
                    if (snapshot.hasError) {
                      return const Text('Could not load recent attendance.');
                    }
                    final items = snapshot.data?['items'] as List? ?? [];
                    if (items.isEmpty) {
                      return const Text('No attendance recorded yet.');
                    }
                    return Column(
                      children: [
                        for (var i = 0; i < items.length; i++) ...[
                          if (i > 0) const Divider(height: 1),
                          _AttendanceRow(items[i] as Map<String, dynamic>),
                        ],
                      ],
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusBanner extends StatelessWidget {
  const _StatusBanner({
    required this.status,
    required this.date,
    required this.complete,
  });
  final String status;
  final DateTime? date;
  final bool complete;

  @override
  Widget build(BuildContext context) => Container(
    decoration: BoxDecoration(
      color: const Color(0xff025f32),
      borderRadius: BorderRadius.circular(16),
    ),
    padding: const EdgeInsets.all(18),
    child: Row(
      children: [
        CircleAvatar(
          radius: 24,
          backgroundColor: const Color(0xff048b49),
          foregroundColor: Colors.white,
          child: Icon(complete ? Icons.check_rounded : Icons.schedule_rounded),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Attendance status',
                style: TextStyle(
                  color: Color(0xffdceee3),
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                status,
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                  color: Colors.white,
                  fontWeight: FontWeight.w700,
                ),
              ),
              if (date != null) ...[
                const SizedBox(height: 4),
                Text(
                  MaterialLocalizations.of(context).formatMediumDate(date!),
                  style: const TextStyle(color: Color(0xffdceee3)),
                ),
              ],
            ],
          ),
        ),
      ],
    ),
  );
}

class _AttendanceSection extends StatelessWidget {
  const _AttendanceSection({
    required this.icon,
    required this.title,
    required this.child,
    this.action,
  });
  final IconData icon;
  final String title;
  final Widget child;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: const Color(0xfffcfcfc),
      border: Border.all(color: const Color(0xffe6eae8)),
      borderRadius: BorderRadius.circular(14),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Icon(icon, color: Theme.of(context).colorScheme.primary),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                title,
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
              ),
            ),
            ?action,
          ],
        ),
        const SizedBox(height: 12),
        child,
      ],
    ),
  );
}

class _PunchTime extends StatelessWidget {
  const _PunchTime({
    required this.icon,
    required this.label,
    required this.value,
  });
  final IconData icon;
  final String label;
  final Object? value;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(10),
    decoration: BoxDecoration(
      color: const Color(0xfff0f5f1),
      borderRadius: BorderRadius.circular(9),
    ),
    child: Row(
      children: [
        Container(
          padding: const EdgeInsets.all(7),
          decoration: BoxDecoration(
            color: const Color(0xffe0f1e7),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Icon(icon, size: 20, color: const Color(0xff06713b)),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                label,
                style: const TextStyle(fontSize: 13, color: Color(0xff454d4a)),
              ),
              const SizedBox(height: 2),
              Text(
                _localTime(value) ?? '—',
                style: const TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w700,
                  color: Color(0xff053326),
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

class _AttendanceNote extends StatelessWidget {
  const _AttendanceNote(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Semantics(liveRegion: true, child: Text(text)),
  );
}

class _AttendanceAction extends StatelessWidget {
  const _AttendanceAction({
    required this.onPressed,
    required this.label,
    this.icon = Icons.qr_code_scanner_rounded,
  });
  final VoidCallback? onPressed;
  final String label;
  final IconData icon;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: FilledButton.icon(
      onPressed: onPressed,
      icon: Icon(icon),
      label: Text(label),
    ),
  );
}

class _AttendanceRow extends StatelessWidget {
  const _AttendanceRow(this.row);
  final Map<String, dynamic> row;
  @override
  Widget build(BuildContext context) {
    final rawDate = row['workDate'] as String;
    final date = DateTime.tryParse(rawDate);
    final status = _humanStatus(row['status']);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            Icons.event_outlined,
            size: 20,
            color: Theme.of(context).colorScheme.primary,
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  date == null
                      ? rawDate
                      : MaterialLocalizations.of(
                          context,
                        ).formatMediumDate(date),
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                Text(
                  'IN ${_localTime(row['checkIn']) ?? '—'}    OUT ${_localTime(row['checkOut']) ?? '—'}',
                ),
                Text(
                  status,
                  style: TextStyle(
                    color: Theme.of(context).colorScheme.primary,
                  ),
                ),
              ],
            ),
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
              _AttendanceRow(row as Map<String, dynamic>),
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
