// ATT2-APP byte construction example. Private-key signing belongs to Android Keystore.
import 'dart:convert';
import 'dart:typed_data';

const String punchPath = '/api/v1/attendance/punches';

Uint8List punchMessage({
  required Uint8List bodyBytes,
  required String Function(Uint8List) sha256Hex,
}) {
  final body = jsonDecode(utf8.decode(bodyBytes)) as Map<String, dynamic>;
  final hash = sha256Hex(bodyBytes);
  if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(hash)) {
    throw FormatException('Expected a lowercase hex SHA-256 digest.');
  }
  final lines = [
    'ATT2-APP',
    'POST',
    punchPath,
    body['device_id'] as String,
    body['challenge_id'] as String,
    body['nonce'] as String,
    body['idempotency_key'] as String,
    hash,
  ];
  return Uint8List.fromList(utf8.encode(lines.join('\n')));
}

String deviceSignatureHeader(Uint8List derSignature) {
  return base64Url.encode(derSignature).replaceAll('=', '');
}
