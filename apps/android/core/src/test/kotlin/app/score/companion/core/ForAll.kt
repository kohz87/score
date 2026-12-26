package app.score.companion.core

import kotlin.random.Random

/** A property over many made-up inputs. The seed is fixed, so a failure comes again; it is told with the round. */
fun forAll(rounds: Int = 500, seed: Long = 20261226, check: (Random) -> Unit) {
    repeat(rounds) { n ->
        try {
            check(Random(seed + n))
        } catch (e: Throwable) {
            throw AssertionError("Round $n of seed $seed: ${e.message}", e)
        }
    }
}

fun Random.text(longest: Int, signs: String = "abcXYZ019-_.:/\\\"{}[], \n\u0000é手\u202e\ud83d\udcf1"): String =
    String(CharArray(nextInt(longest + 1)) { signs[nextInt(signs.length)] })

fun <T> Random.one(of: List<T>): T = of[nextInt(of.size)]
