import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

void main() => runApp(const MarkoraApp());

const apiBase = String.fromEnvironment('MARKORA_API_BASE_URL');
const storage = FlutterSecureStorage();
const sessionKey = 'markora.session';
const _canvas = Color(0xfff7f6f1);
const _ink = Color(0xff16271f);
const _green = Color(0xff174c38);
const _muted = Color(0xff4f6056);
const _rule = Color(0xffc1c9c0);

class ApiException implements Exception {
  const ApiException(this.message, this.code);
  final String message;
  final String? code;
}

Future<Map<String, dynamic>> request(
  String path, {
  Map<String, Object>? body,
  String? token,
}) async {
  final base = Uri.tryParse(apiBase);
  if (base == null || base.scheme != 'https' || base.host.isEmpty) {
    throw const ApiException(
      'Configure the HTTPS Markora API URL to sign in.',
      null,
    );
  }
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
  try {
    final uri = Uri.parse(
      '${apiBase.replaceFirst(RegExp(r'/$'), '')}/auth/$path',
    );
    final request = await client.openUrl(body == null ? 'GET' : 'POST', uri);
    request.followRedirects = false;
    if (token != null) {
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
    }
    if (body != null) {
      request.headers.contentType = ContentType.json;
      request.write(jsonEncode(body));
    }
    final response = await request.close().timeout(const Duration(seconds: 15));
    final text = await response
        .transform(utf8.decoder)
        .join()
        .timeout(const Duration(seconds: 15));
    final json = jsonDecode(text) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = json['error'] as Map<String, dynamic>?;
      throw ApiException(
        error?['message'] as String? ?? 'The request failed.',
        error?['code'] as String?,
      );
    }
    return json['data'] as Map<String, dynamic>;
  } finally {
    client.close(force: true);
  }
}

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
          backgroundColor: Color(0xff133528),
          foregroundColor: _canvas,
          surfaceTintColor: Colors.transparent,
          toolbarHeight: 68,
        ),
        inputDecorationTheme: const InputDecorationTheme(
          filled: true,
          fillColor: Color(0xfffffefa),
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
  String? _message;
  bool _checking = true;
  bool _busy = false;
  bool _changeRequired = false;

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
          final user = await request('me', token: saved);
          if (user['role'] == 'EMPLOYEE') {
            _token = saved;
            _account = user['username'] as String;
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
      if (_changeRequired) {
        await request(
          'change-password',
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
        'login',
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
        await request('logout', body: {}, token: token);
        throw const ApiException(
          'Use the Markora website for administrator accounts.',
          null,
        );
      }
      await storage.write(key: sessionKey, value: token);
      _token = token;
      _account = user['username'] as String;
      _changeRequired = data['mustChangePassword'] == true;
    });
  }

  Future<void> _clearSession() async {
    await storage.delete(key: sessionKey);
    _token = null;
    _account = null;
    _changeRequired = false;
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
      _message = error.message;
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

  @override
  Widget build(BuildContext context) {
    final signedIn = _token != null && !_changeRequired;
    return Scaffold(
      appBar: AppBar(
        title: const Text(
          'Markora',
          style: TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.7),
        ),
      ),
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
                              signedIn
                                  ? 'Signed in'
                                  : _changeRequired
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
                              signedIn
                                  ? 'Employee account'
                                  : _changeRequired
                                  ? 'Choose a new password, then sign in again.'
                                  : 'Use the credentials your administrator gave you.',
                              style: Theme.of(
                                context,
                              ).textTheme.bodyMedium?.copyWith(color: _muted),
                            ),
                            const SizedBox(height: 24),
                            if (signedIn)
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 16,
                                  vertical: 14,
                                ),
                                decoration: BoxDecoration(
                                  color: const Color(0xffe9efe5),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Row(
                                  children: [
                                    const Icon(
                                      Icons.check_circle_outline,
                                      color: _green,
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Text(_account ?? 'Active session'),
                                    ),
                                  ],
                                ),
                              )
                            else ...[
                              if (!_changeRequired) ...[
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
                                _changeRequired
                                    ? 'Current password'
                                    : 'Password',
                                hint: AutofillHints.password,
                                secret: true,
                              ),
                              if (_changeRequired)
                                _field(
                                  _newPassword,
                                  'New password',
                                  hint: AutofillHints.newPassword,
                                  secret: true,
                                  minimum: 15,
                                ),
                              FilledButton(
                                onPressed: _busy ? null : _submit,
                                child: Text(
                                  _busy
                                      ? 'Please wait…'
                                      : _changeRequired
                                      ? 'Change password'
                                      : 'Sign in',
                                ),
                              ),
                            ],
                            if (_token != null)
                              Padding(
                                padding: const EdgeInsets.only(top: 12),
                                child: OutlinedButton(
                                  onPressed: _busy
                                      ? null
                                      : () => _run(() async {
                                          try {
                                            await request(
                                              'logout',
                                              token: _token,
                                              body: {},
                                            );
                                          } on ApiException catch (error) {
                                            if (error.code !=
                                                'UNAUTHENTICATED') {
                                              rethrow;
                                            }
                                          }
                                          await _clearSession();
                                        }),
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
    int minimum = 1,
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
          helperText: minimum > 1 ? 'At least $minimum characters' : null,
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
          return (trim ? text.trim() : text).length < minimum
              ? 'Check this field.'
              : null;
        },
      ),
    );
  }
}
