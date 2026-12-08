import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

const apiBase = String.fromEnvironment('MARKORA_API_BASE_URL');
const storage = FlutterSecureStorage();

class ApiException implements Exception {
  const ApiException(this.message, this.code, {this.fields});
  final String message;
  final String? code;
  final Map<String, dynamic>? fields;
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
    final uri = Uri.parse('${apiBase.replaceFirst(RegExp(r'/$'), '')}/$path');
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
        fields: error?['fields'] as Map<String, dynamic>?,
      );
    }
    return json['data'] as Map<String, dynamic>;
  } finally {
    client.close(force: true);
  }
}
