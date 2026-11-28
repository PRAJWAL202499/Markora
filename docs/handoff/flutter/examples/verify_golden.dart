// Run with Dart and OpenSSL on the host. No Android device or network is used.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'signing_bytes.dart';

void require(bool condition, String description) {
  if (!condition) throw StateError('FAIL $description');
}

String hexOf(List<int> bytes) =>
    bytes.map((byte) => byte.toRadixString(16).padLeft(2, '0')).join();

Uint8List bytesFromHex(String value) {
  require(value.length.isEven && RegExp(r'^[0-9a-f]+$').hasMatch(value), 'fixture hex');
  final bytes = Uint8List(value.length ~/ 2);
  for (var index = 0; index < bytes.length; index++) {
    final offset = index * 2;
    bytes[index] = int.parse(value.substring(offset, offset + 2), radix: 16);
  }
  return bytes;
}

void main() {
  final file = File.fromUri(
    Platform.script.resolve('../../shared/flutter-signing-vector.json'),
  );
  final fixture = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
  final vector = fixture['app'] as Map<String, dynamic>;
  final openssl = Platform.environment['OPENSSL_BIN'] ?? 'openssl';
  final temp = Directory.systemTemp.createTempSync('markora-dart-golden-');

  File artifact(String name) => File.fromUri(temp.uri.resolve(name));

  try {
    final body = bytesFromHex(vector['body_hex'] as String);
    require(hexOf(utf8.encode(utf8.decode(body))) == vector['body_hex'], 'UTF-8 body bytes');
    final message = punchMessage(
      bodyBytes: body,
      sha256Hex: (bytes) {
        final bodyFile = artifact('body.bin')..writeAsBytesSync(bytes);
        final result = Process.runSync(openssl, ['dgst', '-sha256', '-r', bodyFile.path]);
        require(result.exitCode == 0, 'OpenSSL SHA-256');
        final digest = (result.stdout as String).split(RegExp(r'\s+')).first;
        require(digest == vector['body_sha256'], 'body SHA-256');
        return digest;
      },
    );
    require(hexOf(message) == vector['message_hex'], 'signed message hex');
    require(
      utf8.decode(message) == utf8.decode(bytesFromHex(vector['message_hex'] as String)),
      'signed message UTF-8',
    );

    final expected = vector['signature_der_base64url'] as String;
    final signature = base64Url.decode(base64Url.normalize(expected));
    require(deviceSignatureHeader(signature) == expected, 'DER/base64url round trip');

    final publicKey = artifact('public.pem')
      ..writeAsStringSync(vector['public_key_pem'] as String);
    final signatureFile = artifact('signature.der')..writeAsBytesSync(signature);
    final messageFile = artifact('message.bin')..writeAsBytesSync(message);
    ProcessResult verify() => Process.runSync(openssl, [
      'dgst',
      '-sha256',
      '-verify',
      publicKey.path,
      '-signature',
      signatureFile.path,
      messageFile.path,
    ]);

    require(verify().exitCode == 0, 'published P-256 DER signature');
    messageFile.writeAsBytesSync([...message, 10]);
    require(verify().exitCode != 0, 'tampered message with extra LF');
    stdout.writeln(
      'PASS Dart ATT2-APP UTF-8, SHA-256, message, DER/base64url and tamper check.',
    );
  } finally {
    for (final name in ['body.bin', 'public.pem', 'signature.der', 'message.bin']) {
      final tempFile = artifact(name);
      if (tempFile.existsSync()) tempFile.deleteSync();
    }
    temp.deleteSync();
  }
}
