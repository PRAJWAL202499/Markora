part of 'attendance.dart';

Color _tone(Object? status) => switch (status) {
  'ABSENT' => const Color(0xffa62d32),
  'HALF_DAY' ||
  'INCOMPLETE' ||
  'EARLY_OUT_PENDING' ||
  'HOLIDAY_WORK_PENDING' ||
  'PENDING' => const Color(0xff865b09),
  'HOLIDAY_WORKED' => const Color(0xff12666c),
  'PRESENT' || 'CHECKED_IN' => const Color(0xff12603b),
  _ => const Color(0xff53635f),
};

class _StatusLabel extends StatelessWidget {
  const _StatusLabel(this.label, this.status);
  final String label;
  final Object? status;
  @override
  Widget build(BuildContext context) {
    final tone = _tone(status);
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: Color.lerp(Colors.white, tone, .13),
          borderRadius: BorderRadius.circular(7),
        ),
        child: Text(
          label,
          style: TextStyle(color: tone, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}

class _Ring extends StatelessWidget {
  const _Ring(this.value, {this.large = false});
  final num? value;
  final bool large;
  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: large ? 108 : 62,
    child: Stack(
      alignment: Alignment.center,
      children: [
        Positioned.fill(
          child: CircularProgressIndicator(
            value: ((value ?? 0) / 100).clamp(0, 1).toDouble(),
            strokeWidth: large ? 8 : 5,
            backgroundColor: const Color(0xffe4ece7),
          ),
        ),
        Text(
          value == null ? '—' : '$value%',
          style: TextStyle(
            fontWeight: FontWeight.bold,
            fontSize: large ? 24 : 16,
          ),
        ),
      ],
    ),
  );
}

class _PerformanceTile extends StatelessWidget {
  const _PerformanceTile({
    required this.future,
    required this.token,
    required this.openHistory,
  });
  final Future<Map<String, dynamic>> future;
  final String token;
  final VoidCallback openHistory;
  @override
  Widget build(BuildContext context) => FutureBuilder(
    future: future,
    builder: (context, snap) {
      final month = snap.data?['month'] as String?;
      return Card(
        color: Colors.white,
        margin: EdgeInsets.zero,
        elevation: 0,
        shape: RoundedRectangleBorder(
          side: const BorderSide(color: Color(0xffdde5e0)),
          borderRadius: BorderRadius.circular(14),
        ),
        child: ListTile(
          contentPadding: const EdgeInsets.all(14),
          leading: _Ring(snap.data?['percentage']),
          title: const Text(
            'Attendance performance',
            style: TextStyle(fontWeight: FontWeight.bold),
          ),
          subtitle: Text(
            month != null
                ? '${MaterialLocalizations.of(context).formatMonthYear(DateTime.parse("$month-01"))}\nView monthly breakdown'
                : snap.hasError
                ? 'Summary unavailable · Tap to retry'
                : 'Loading monthly summary…',
          ),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute(
              builder: (_) =>
                  _PerformanceScreen(token: token, openHistory: openHistory),
            ),
          ),
        ),
      );
    },
  );
}

class _PerformanceScreen extends StatefulWidget {
  const _PerformanceScreen({required this.token, required this.openHistory});
  final String token;
  final VoidCallback openHistory;
  @override
  State<_PerformanceScreen> createState() => _PerformanceState();
}

class _PerformanceState extends State<_PerformanceScreen> {
  String? month;
  late Future<Map<String, dynamic>> result;
  @override
  void initState() {
    super.initState();
    result = load();
  }

  Future<Map<String, dynamic>> load() => request(
    'attendance/me/performance${month == null ? '' : '?month=$month'}',
    token: widget.token,
  );
  void select(DateTime date) {
    setState(() {
      month = date.toIso8601String().substring(0, 7);
      result = load();
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Attendance performance')),
    body: SafeArea(
      child: FutureBuilder(
        future: result,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snap.hasError) {
            return Center(
              child: TextButton(
                onPressed: () => setState(() => result = load()),
                child: const Text('Could not load performance. Retry'),
              ),
            );
          }
          final data = snap.requireData;
          final start = DateTime.parse("${data['month']}-01");
          final today = data['today'] as String;
          final days = {for (final row in data['days']) row['workDate']: row};
          final stats = data['summary'] as Map?;
          final title = MaterialLocalizations.of(
            context,
          ).formatMonthYear(start);
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text('Your monthly attendance'),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  IconButton(
                    tooltip: 'Previous month',
                    onPressed:
                        (data['month'] as String).compareTo(
                              data['firstMonth'] as String,
                            ) >
                            0
                        ? () => select(DateTime(start.year, start.month - 1))
                        : null,
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Text(title),
                  IconButton(
                    tooltip: 'Next month',
                    onPressed: data['month'] == today.substring(0, 7)
                        ? null
                        : () => select(DateTime(start.year, start.month + 1)),
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
              _AttendanceSection(
                icon: Icons.insights_outlined,
                title: 'Attendance rate',
                child: Column(
                  children: [
                    _Ring(data['percentage'], large: true),
                    const SizedBox(height: 12),
                    Text(
                      stats == null
                          ? 'No attendance data for this month.'
                          : "${stats['totalCredit']} credits · ${stats['scheduledDays']} scheduled days",
                    ),
                    if (stats != null) ...[
                      const Divider(),
                      Wrap(
                        spacing: 16,
                        runSpacing: 8,
                        children: [
                          for (final entry in {
                            'Full days': 'fullDays',
                            'Half days': 'halfDays',
                            'Absent': 'absentDays',
                            'Off days': 'offDays',
                            'Holidays worked': 'holidayWorkedDays',
                            'Pending': 'pendingDays',
                          }.entries)
                            Text('${entry.key}  ${stats[entry.value]}'),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 12),
              _AttendanceSection(
                icon: Icons.calendar_month_outlined,
                title: title,
                child: Column(
                  children: [
                    Row(
                      children: [
                        for (final day in [
                          'Su',
                          'Mo',
                          'Tu',
                          'We',
                          'Th',
                          'Fr',
                          'Sa',
                        ])
                          Expanded(child: Center(child: Text(day))),
                      ],
                    ),
                    GridView.count(
                      crossAxisCount: 7,
                      shrinkWrap: true,
                      physics: const NeverScrollableScrollPhysics(),
                      childAspectRatio: .84,
                      children: [
                        for (var i = 0; i < start.weekday % 7; i++)
                          const SizedBox(),
                        for (
                          var i = 1;
                          i <= DateTime(start.year, start.month + 1, 0).day;
                          i++
                        )
                          Builder(
                            builder: (context) {
                              final key = DateTime(
                                start.year,
                                start.month,
                                i,
                              ).toIso8601String().substring(0, 10);
                              final row = days[key];
                              final status = row?['status'];
                              final tone = _tone(status);
                              final symbol = switch (status) {
                                'PRESENT' => '✓',
                                'ABSENT' => '×',
                                'HALF_DAY' => '½',
                                'HOLIDAY' => '–',
                                'HOLIDAY_WORKED' => '+',
                                null => '',
                                _ => '·',
                              };
                              return Semantics(
                                label: '$key, ${_humanStatus(status)}',
                                child: InkWell(
                                  onTap: row == null
                                      ? null
                                      : () => showModalBottomSheet(
                                          context: context,
                                          builder: (_) => SafeArea(
                                            child: Padding(
                                              padding: const EdgeInsets.all(20),
                                              child: _AttendanceRow(
                                                Map<String, dynamic>.from(row),
                                              ),
                                            ),
                                          ),
                                        ),
                                  child: Container(
                                    margin: const EdgeInsets.all(2),
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(
                                      color: row == null
                                          ? Colors.transparent
                                          : Color.lerp(Colors.white, tone, .12),
                                      borderRadius: BorderRadius.circular(6),
                                      border: key == today
                                          ? Border.all(color: tone)
                                          : null,
                                    ),
                                    child: Text(
                                      '$i\n$symbol',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: tone,
                                        height: 1.1,
                                      ),
                                    ),
                                  ),
                                ),
                              );
                            },
                          ),
                      ],
                    ),
                    const Text(
                      '✓ Full   ½ Half   × Absent   – Off   + Holiday worked   · Open or pending',
                      style: TextStyle(fontSize: 12),
                    ),
                  ],
                ),
              ),
              TextButton.icon(
                onPressed: () {
                  Navigator.pop(context);
                  widget.openHistory();
                },
                icon: const Icon(Icons.history),
                label: const Text('View attendance history'),
              ),
            ],
          );
        },
      ),
    ),
  );
}
