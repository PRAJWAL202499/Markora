import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'api.dart';
import 'attendance.dart';

void main() => runApp(const MarkoraApp());

const sessionKey = 'markora.session';
const _canvas = Color(0xfff7f8f8);
const _ink = Color(0xff101715);
const _green = Color(0xff025f32);
const _muted = Color(0xff454d4a);
const _rule = Color(0xffc5d2cc);

class MarkoraApp extends StatelessWidget {
  const MarkoraApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Markora',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: _green).copyWith(
          primary: _green,
          onPrimary: Colors.white,
          surface: _canvas,
          onSurface: _ink,
        ),
        scaffoldBackgroundColor: _canvas,
        appBarTheme: const AppBarTheme(
          backgroundColor: Colors.white,
          foregroundColor: _ink,
          surfaceTintColor: Colors.transparent,
          toolbarHeight: 56,
          systemOverlayStyle: SystemUiOverlayStyle(
            statusBarColor: Color(0xff0d3529),
            statusBarIconBrightness: Brightness.light,
          ),
        ),
        inputDecorationTheme: const InputDecorationTheme(
          filled: true,
          fillColor: Color(0xfffcfcfc),
          labelStyle: TextStyle(color: _muted),
          contentPadding: EdgeInsets.symmetric(horizontal: 14, vertical: 16),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.all(Radius.circular(8)),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.all(Radius.circular(8)),
            borderSide: BorderSide(color: _rule),
          ),
        ),
        filledButtonTheme: FilledButtonThemeData(
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(52),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
            textStyle: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      ),
      home: const SignInPage(),
    );
  }
}

class _MarkoraWordmark extends StatelessWidget {
  const _MarkoraWordmark({this.employee = false});
  final bool employee;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      const CustomPaint(size: Size(34, 22), painter: _MarkoraMark()),
      const SizedBox(width: 7),
      const Flexible(
        child: Text(
          'Markora',
          style: TextStyle(
            fontSize: 24,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.8,
          ),
        ),
      ),
      if (employee) ...[
        Container(
          margin: const EdgeInsets.symmetric(horizontal: 12),
          width: 1,
          height: 18,
          color: const Color(0xff52786b),
        ),
        const Flexible(
          child: Text(
            'Employee',
            style: TextStyle(fontSize: 14, color: _muted),
          ),
        ),
      ],
    ],
  );
}

class _MarkoraMark extends CustomPainter {
  const _MarkoraMark();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 34, size.height / 22);
    final mark = Path()
      ..moveTo(0, 21)
      ..lineTo(9, 2)
      ..quadraticBezierTo(10.5, -1, 12.5, 2)
      ..lineTo(17, 11)
      ..lineTo(22, 2)
      ..quadraticBezierTo(24, -1, 25.5, 2)
      ..lineTo(34, 21)
      ..lineTo(28, 21)
      ..lineTo(23.5, 11)
      ..lineTo(17, 21)
      ..lineTo(10.5, 11)
      ..lineTo(6, 21)
      ..close();
    canvas.drawPath(mark, Paint()..color = const Color(0xff05bf50));
  }

  @override
  bool shouldRepaint(_MarkoraMark oldDelegate) => false;
}

class SignInPage extends StatefulWidget {
  const SignInPage({super.key});

  @override
  State<SignInPage> createState() => _SignInPageState();
}

class _SignInPageState extends State<SignInPage> {
  final _form = GlobalKey<FormState>();
  final _organization = TextEditingController();
  final _username = TextEditingController();
  final _password = TextEditingController();
  final _newPassword = TextEditingController();
  final _visiblePasswords = <TextEditingController>{};
  String? _token;
  String? _account;
  String? _employeeUserId;
  String? _message;
  int _tab = 0;
  bool _checking = true;
  bool _busy = false;
  bool _changeRequired = false;
  bool _changingPassword = false;
  bool get _showPasswordChange => _changeRequired || _changingPassword;

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    try {
      final saved = await storage.read(key: sessionKey);
      if (saved != null) {
        try {
          final user = await request('auth/me', token: saved);
          if (user['role'] == 'EMPLOYEE') {
            _token = saved;
            _tab = 0;
            _account = user['username'] as String;
            _employeeUserId = user['id'] as String;
          } else {
            await storage.delete(key: sessionKey);
          }
        } on ApiException catch (error) {
          if (error.code == 'PASSWORD_CHANGE_REQUIRED') {
            _token = saved;
            _changeRequired = true;
          } else if (error.code == 'UNAUTHENTICATED' ||
              error.code == 'ACCOUNT_DISABLED') {
            await storage.delete(key: sessionKey);
          } else {
            rethrow;
          }
        }
      }
    } catch (_) {
      _message = 'Could not restore your session. Sign in to continue.';
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _submit() async {
    if (_busy || !_form.currentState!.validate()) return;
    await _run(() async {
      if (_showPasswordChange) {
        await request(
          'auth/change-password',
          token: _token,
          body: {
            'currentPassword': _password.text,
            'newPassword': _newPassword.text,
          },
        );
        await _clearSession();
        _message = 'Password changed. Sign in with your new password.';
        return;
      }

      final data = await request(
        'auth/login',
        body: {
          'organizationCode': _organization.text.trim(),
          'username': _username.text.trim(),
          'password': _password.text,
          'client': 'mobile',
        },
      );
      final user = data['user'] as Map<String, dynamic>;
      final token = data['accessToken'] as String;
      if (user['role'] != 'EMPLOYEE') {
        await request('auth/logout', body: {}, token: token);
        throw const ApiException(
          'Use the Markora website for administrator accounts.',
          null,
        );
      }
      await storage.write(key: sessionKey, value: token);
      _token = token;
      _tab = 0;
      _account = user['username'] as String;
      _employeeUserId = user['id'] as String;
      _changeRequired = data['mustChangePassword'] == true;
    });
  }

  Future<void> _clearSession() async {
    await storage.delete(key: sessionKey);
    _token = null;
    _account = null;
    _employeeUserId = null;
    _changeRequired = false;
    _changingPassword = false;
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await action();
    } on ApiException catch (error) {
      _message = error.fields?['newPassword'] as String? ?? error.message;
    } catch (_) {
      _message = 'Could not complete the request. Try again.';
    } finally {
      if (mounted) {
        _password.clear();
        _newPassword.clear();
        setState(() {
          _visiblePasswords.clear();
          _busy = false;
        });
      }
    }
  }

  @override
  void dispose() {
    _organization.dispose();
    _username.dispose();
    _password.dispose();
    _newPassword.dispose();
    super.dispose();
  }

  Future<void> _signOut() => _run(() async {
    try {
      await request('auth/logout', token: _token, body: {});
    } on ApiException catch (error) {
      if (error.code != 'UNAUTHENTICATED') rethrow;
    }
    await _clearSession();
  });

  @override
  Widget build(BuildContext context) {
    if (!_checking &&
        _token != null &&
        !_showPasswordChange &&
        _employeeUserId != null) {
      return Scaffold(
        appBar: AppBar(
          title: const _MarkoraWordmark(employee: true),
          actions: [
            IconButton(
              tooltip: 'Account',
              icon: const Icon(Icons.person_outline),
              onPressed: () => setState(() => _tab = 2),
            ),
          ],
        ),
        bottomNavigationBar: NavigationBar(
          selectedIndex: _tab,
          height: 66,
          backgroundColor: Colors.white,
          indicatorColor: const Color(0xffdcf5e5),
          onDestinationSelected: (i) => setState(() => _tab = i),
          destinations: const [
            NavigationDestination(
              icon: Icon(Icons.home_outlined),
              label: 'Home',
            ),
            NavigationDestination(icon: Icon(Icons.history), label: 'History'),
            NavigationDestination(
              icon: Icon(Icons.person_outline),
              label: 'Profile',
            ),
          ],
        ),
        body: SafeArea(
          child: AttendancePanel(
            userId: _employeeUserId!,
            username: _account ?? '',
            token: _token!,
            sessionMessage: _message,
            tab: _tab,
            openHistory: () => setState(() => _tab = 1),
            changePassword: () => setState(() {
              _changingPassword = true;
              _message = null;
            }),
            signOut: _busy ? null : _signOut,
          ),
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: const _MarkoraWordmark()),
      body: SafeArea(
        child: _checking
            ? const Center(
                child: CircularProgressIndicator(
                  semanticsLabel: 'Checking session',
                ),
              )
            : Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(24, 32, 24, 36),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 420),
                    child: AutofillGroup(
                      child: Form(
                        key: _form,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              _showPasswordChange
                                  ? 'Change password'
                                  : 'Employee sign in',
                              style: Theme.of(context).textTheme.headlineMedium
                                  ?.copyWith(
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: -0.8,
                                  ),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              _showPasswordChange
                                  ? 'Choose a new password, then sign in again.'
                                  : 'Use the credentials your administrator gave you.',
                              style: Theme.of(
                                context,
                              ).textTheme.bodyMedium?.copyWith(color: _muted),
                            ),
                            const SizedBox(height: 24),
                            if (!_showPasswordChange) ...[
                              _field(
                                _organization,
                                'Organization code',
                                trim: true,
                              ),
                              _field(
                                _username,
                                'Username',
                                hint: AutofillHints.username,
                                trim: true,
                              ),
                            ],
                            _field(
                              _password,
                              _showPasswordChange
                                  ? 'Current password'
                                  : 'Password',
                              hint: AutofillHints.password,
                              secret: true,
                            ),
                            if (_showPasswordChange)
                              _field(
                                _newPassword,
                                'New password',
                                hint: AutofillHints.newPassword,
                                secret: true,
                                newPassword: true,
                              ),
                            FilledButton(
                              onPressed: _busy ? null : _submit,
                              child: Text(
                                _busy
                                    ? 'Please wait…'
                                    : _showPasswordChange
                                    ? 'Change password'
                                    : 'Sign in',
                              ),
                            ),
                            if (_changingPassword)
                              TextButton(
                                onPressed: _busy
                                    ? null
                                    : () => setState(() {
                                        _changingPassword = false;
                                        _password.clear();
                                        _newPassword.clear();
                                        _visiblePasswords.clear();
                                        _message = null;
                                      }),
                                child: const Text('Cancel'),
                              ),
                            if (_token != null)
                              Padding(
                                padding: const EdgeInsets.only(top: 12),
                                child: OutlinedButton(
                                  onPressed: _busy ? null : _signOut,
                                  child: const Text('Sign out'),
                                ),
                              ),
                            if (_message case final message?)
                              Padding(
                                padding: const EdgeInsets.only(top: 12),
                                child: Semantics(
                                  liveRegion: true,
                                  child: Container(
                                    padding: const EdgeInsets.all(12),
                                    decoration: BoxDecoration(
                                      color: const Color(0xffe9efe5),
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    child: Text(message),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
      ),
    );
  }

  Widget _field(
    TextEditingController controller,
    String label, {
    String? hint,
    bool secret = false,
    bool trim = false,
    bool newPassword = false,
  }) {
    final visible = _visiblePasswords.contains(controller);
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: TextFormField(
        controller: controller,
        enabled: !_busy,
        obscureText: secret && !visible,
        autocorrect: false,
        enableSuggestions: !secret,
        autofillHints: hint == null ? null : [hint],
        decoration: InputDecoration(
          labelText: label,
          helperText: newPassword ? '10–128 characters' : null,
          suffixIcon: secret
              ? IconButton(
                  tooltip: visible ? 'Hide $label' : 'Show $label',
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          if (visible) {
                            _visiblePasswords.remove(controller);
                          } else {
                            _visiblePasswords.add(controller);
                          }
                        }),
                  icon: Icon(
                    visible
                        ? Icons.visibility_off_outlined
                        : Icons.visibility_outlined,
                  ),
                )
              : null,
        ),
        validator: (value) {
          final text = value ?? '';
          if (newPassword) {
            final length = text.runes.length;
            return length < 10 || length > 128
                ? 'Use 10–128 characters.'
                : null;
          }
          return (trim ? text.trim() : text).isEmpty
              ? 'Check this field.'
              : null;
        },
      ),
    );
  }
}
