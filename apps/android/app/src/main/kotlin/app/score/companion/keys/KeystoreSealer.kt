package app.score.companion.keys

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import app.score.companion.core.keep.Sealer
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-GCM with a key of the Keystore. A copy of the app's files is worth nothing on another phone, nor on this one after `forget`. */
class KeystoreSealer(private val hasSealed: () -> Boolean) : Sealer {
    private val store: KeyStore get() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    override fun seal(plain: ByteArray): ByteArray = asSecurity {
        // Another key would shut for ever what an earlier one sealed, so a new one is made only when nothing lies there.
        val key = key() ?: if (hasSealed()) throw GeneralSecurityException("The key is gone") else make()
        // The Keystore chooses a new nonce each time and takes none from the app.
        val cipher = Cipher.getInstance(WAY).apply { init(Cipher.ENCRYPT_MODE, key) }
        cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray = asSecurity {
        val key = key()
        if (key == null || sealed.size < NONCE + TAG_BITS / 8) throw GeneralSecurityException("Nothing to open")
        val cipher = Cipher.getInstance(WAY).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, sealed, 0, NONCE)) }
        cipher.doFinal(sealed, NONCE, sealed.size - NONCE)
    }

    fun forget() = store.run { if (containsAlias(ALIAS)) deleteEntry(ALIAS) }

    private fun key() = store.getKey(ALIAS, null) as? SecretKey

    private fun make(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply { init(spec) }.generateKey()
    }

    private inline fun <T> asSecurity(block: () -> T): T = try {
        block()
    } catch (e: ProviderException) {
        throw GeneralSecurityException(e)
    }

    private companion object {
        const val ALIAS = "score-store"
        const val WAY = "AES/GCM/NoPadding"
        const val NONCE = 12
        const val TAG_BITS = 128
    }
}
