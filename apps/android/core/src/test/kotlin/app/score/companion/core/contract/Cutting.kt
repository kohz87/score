package app.score.companion.core.contract

import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

/**
 * A wire between the phone and Score that can break after any byte, in either direction, and counts what goes over it. It comes to Score's door
 * from another address of this computer each time: the door lets one address begin only so many connections a minute, and here they are
 * hundreds.
 */
class Cutting(private val port: Int) : AutoCloseable {
    /** For the next connection: how many bytes may go up and down before it breaks. */
    @Volatile
    var budget: () -> Pair<Long, Long> = { Long.MAX_VALUE to Long.MAX_VALUE }
    val up = AtomicLong()
    val down = AtomicLong()
    val cuts = AtomicLong()
    private val open = CopyOnWriteArrayList<Socket>()
    private val here = InetAddress.getByName("127.0.0.1")
    private val door = ServerSocket(0, 50, here)
    val at get() = door.localPort

    init {
        thread(isDaemon = true) {
            var n = 0
            while (!door.isClosed) {
                val phone = try { door.accept() } catch (_: IOException) { break }
                val score = try { Socket(here, port, InetAddress.getByName("127.0.0.${2 + n++ % 250}"), 0) } catch (_: IOException) { phone.close(); continue }
                open += listOf(phone, score)
                val (most, least) = budget()
                val end = { for (one in listOf(phone, score)) runCatching { one.close() } }
                carry(phone, score, most, up, end)
                carry(score, phone, least, down, end)
            }
        }
    }

    private fun carry(from: Socket, to: Socket, budget: Long, count: AtomicLong, end: () -> Unit) = thread(isDaemon = true) {
        val bytes = ByteArray(16 * 1024)
        var left = budget
        try {
            while (true) {
                val n = from.getInputStream().read(bytes)
                if (n < 0) break
                val goes = minOf(n.toLong(), left).toInt()
                to.getOutputStream().write(bytes, 0, goes)
                count.addAndGet(goes.toLong())
                left -= goes
                if (left == 0L) {
                    cuts.incrementAndGet()
                    // What had come through is still read, now and then; closed at once, the other side loses that too.
                    if (budget % 2 == 0L) runCatching { to.shutdownOutput(); Thread.sleep(20) }
                    break
                }
            }
        } catch (_: IOException) {
            // The other half ended it.
        }
        end()
    }

    override fun close() {
        door.close()
        open.forEach { runCatching { it.close() } }
    }
}
