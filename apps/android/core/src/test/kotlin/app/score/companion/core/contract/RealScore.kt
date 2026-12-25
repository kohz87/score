package app.score.companion.core.contract

import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject

/** Score itself, by the server's own test helpers: `door/open-door.session.mjs`, which connects back here and takes one word a line. */
class RealScore : AutoCloseable {
    private val repository = File(System.getProperty("score.repository"))
    private val waiting = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).apply { soTimeout = 120_000 }
    private val log = File.createTempFile("score-door", ".log").apply { deleteOnExit() }
    private val program = ProcessBuilder("node", "$repository/node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs")
        .directory(File(repository, "apps/android/door"))
        .redirectErrorStream(true)
        .redirectOutput(log)
        .apply { environment()["SCORE_APP_TEST_PORT"] = waiting.localPort.toString() }
        .start()
    private val line = try {
        waiting.accept()
    } catch (e: java.io.IOException) {
        program.destroy()
        throw AssertionError("Score didn't start:\n${log.readText()}", e)
    }
    private val said = line.inputStream.bufferedReader()

    init {
        answer()
    }

    fun tell(word: String): JsonElement {
        line.outputStream.write("$word\n".toByteArray())
        return answer()
    }

    private fun answer(): JsonElement {
        val text = said.readLine() ?: throw AssertionError("Score ended:\n${log.readText()}")
        return Json.parseToJsonElement(text).jsonObject["ok"] ?: throw AssertionError(text)
    }

    override fun close() {
        line.close()
        waiting.close()
        if (!program.waitFor(30, TimeUnit.SECONDS)) program.destroy()
        // Its own setup says here whether it tried to start a real program.
        check(program.exitValue() == 0) { log.readText() }
        log.delete()
    }
}
