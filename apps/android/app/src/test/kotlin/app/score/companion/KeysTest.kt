package app.score.companion

import android.hardware.biometrics.BiometricPrompt
import android.security.keystore.KeyProperties
import app.score.companion.core.net.Failure
import app.score.companion.core.net.KeyCantSign
import app.score.companion.core.net.Why
import app.score.companion.keys.approvalKey
import app.score.companion.keys.firstThatWorks
import app.score.companion.keys.tlsKey
import app.score.companion.keys.whyNoFinger
import app.score.companion.model.linkingEnded
import app.score.companion.model.notReached
import java.security.ProviderException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What the app asks of the Keystore. That the Keystore keeps to it, only a real phone shows. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class)
class KeysTest {
    @Test
    fun `each approval needs the finger, the face or the PIN, each time anew`() {
        for (inChip in listOf(true, false)) approvalKey(inChip).run {
            assertTrue(isUserAuthenticationRequired)
            assertEquals(0, userAuthenticationValidityDurationSeconds)
            assertEquals(KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL, userAuthenticationType)
            assertTrue(isInvalidatedByBiometricEnrollment)
            assertFalse(isUnlockedDeviceRequired)
            assertEquals(listOf(KeyProperties.DIGEST_SHA256), digests.toList())
            assertEquals(KeyProperties.PURPOSE_SIGN, purposes)
            assertEquals(inChip, isStrongBoxBacked)
        }
    }

    /** Without `DIGEST_NONE` every handshake fails on a real phone, and on no computer. */
    @Test
    fun `the key for TLS signs what Android's TLS hands it, and asks nobody`() {
        for (inChip in listOf(true, false)) tlsKey(inChip).run {
            assertTrue(KeyProperties.DIGEST_NONE in digests)
            assertFalse(isUserAuthenticationRequired)
            assertEquals(KeyProperties.PURPOSE_SIGN, purposes)
            assertEquals(inChip, isStrongBoxBacked)
        }
    }

    @Test
    fun `the secure chip is tried first, then the phone without it, and the last reason goes on`() {
        fun tries(hasChip: Boolean, works: (Boolean) -> Boolean): List<Boolean> = mutableListOf<Boolean>().also { tried ->
            runCatching { firstThatWorks(hasChip) { tried += it; if (works(it)) it else throw if (it) ProviderException() else KeyCantSign() } }
        }
        assertEquals(listOf(true), tries(true) { true })
        assertEquals(listOf(true, false), tries(true) { !it })
        assertEquals(listOf(false), tries(false) { true })
        assertThrows(KeyCantSign::class.java) { firstThatWorks(true) { if (it) throw ProviderException() else throw KeyCantSign() } }
    }

    @Test
    fun `cancelled, locked and unusable are three different things`() {
        assertEquals(Why.NO_FINGER, whyNoFinger(BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED).why)
        assertEquals(Why.FINGER_LOCKED, whyNoFinger(BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT).why)
        assertEquals(Why.FINGER_LOCKED, whyNoFinger(BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT).why)
        assertEquals(Why.FINGER_KEY, whyNoFinger(BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE).why)
    }

    @Test
    fun `every reason has a sentence of its own and a short code under it`() {
        val all = Why.entries.map { linkingEnded(Failure(it, "HK")) }
        assertEquals(all.size, all.map { it.sentence }.toSet().size)
        for (one in all) assertTrue(one.details!!, Regex("[NL][1-8]-HK-A\\d+-\\d+").matches(one.details))
        val reached = listOf(Why.NO_NETWORK, Why.NO_ANSWER, Why.STRANGER, Why.NOT_SECURED, Why.CANT_SIGN)
        assertEquals(reached.size, reached.map { notReached(Failure(it)) }.toSet().size)
    }
}
