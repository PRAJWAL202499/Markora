package com.markora.markora_mobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "markora/attendance_key")
            .setMethodCallHandler { call, result ->
                val id = call.argument<String>("keyId")
                if (id == null || !Regex("[0-9a-f-]{36}").matches(id)) {
                    result.error("INVALID_KEY_ID", "Invalid device key identifier.", null)
                    return@setMethodCallHandler
                }
                val alias = "markora.attendance.$id"
                try {
                    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
                    when (call.method) {
                        "exists" -> result.success(store.containsAlias(alias))
                        "publicKey" -> {
                            if (!store.containsAlias(alias)) {
                                val generator = KeyPairGenerator.getInstance(
                                    KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore"
                                )
                                generator.initialize(
                                    KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                                        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                                        .setDigests(KeyProperties.DIGEST_SHA256)
                                        .build()
                                )
                                generator.generateKeyPair()
                            }
                            val encoded = store.getCertificate(alias).publicKey.encoded
                            val pem = Base64.encodeToString(encoded, Base64.NO_WRAP)
                                .chunked(64).joinToString("\n")
                            result.success("-----BEGIN PUBLIC KEY-----\n$pem\n-----END PUBLIC KEY-----")
                        }
                        "sign" -> {
                            val message = requireNotNull(call.argument<ByteArray>("message"))
                            val key = store.getKey(alias, null) as PrivateKey
                            val signature = Signature.getInstance("SHA256withECDSA").apply {
                                initSign(key)
                                update(message)
                            }
                            result.success(Base64.encodeToString(signature.sign(), Base64.NO_WRAP))
                        }
                        else -> result.notImplemented()
                    }
                } catch (_: Exception) {
                    result.error("KEYSTORE_ERROR", "Could not use this phone's attendance key.", null)
                }
            }
    }
}
