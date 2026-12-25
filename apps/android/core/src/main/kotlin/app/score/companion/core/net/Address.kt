package app.score.companion.core.net

/** `host:port` as Score writes it: an IPv4 address, or a name. Nothing is looked up here. */
data class Address(val host: String, val port: Int) {
    /** What no router sends on over the internet: the same rule as `placeOf` in the server. */
    val isHome: Boolean
        get() {
            val (a, b) = bytesOf(host) ?: return false
            return a == 10 || a == 127 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
        }

    override fun toString() = "$host:$port"

    companion object {
        private val NAME = Regex("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")
        private val PORT = Regex("[1-9][0-9]{0,4}")
        private val BYTE = Regex("0|[1-9][0-9]{0,2}")

        fun read(text: String): Address? {
            val at = text.lastIndexOf(':')
            if (at < 1 || at > 253) return null
            val host = text.substring(0, at)
            val port = text.substring(at + 1)
            if (!PORT.matches(port) || port.toInt() > 65535) return null
            if (bytesOf(host) == null && !NAME.matches(host)) return null
            return Address(host, port.toInt())
        }

        private fun bytesOf(host: String): List<Int>? {
            val parts = host.split('.')
            if (parts.size != 4 || parts.any { !BYTE.matches(it) }) return null
            return parts.map(String::toInt).takeIf { all -> all.all { it <= 255 } }
        }
    }
}
