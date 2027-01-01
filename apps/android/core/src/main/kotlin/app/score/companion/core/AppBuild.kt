package app.score.companion.core

/** The number that Score hears in `x-score-app`, so that it can say when the app is too old. Set once, at the start. */
object AppBuild {
    @Volatile
    var number: Int = 1

    /** SHA-256 of the certificate that signed this app, in hex, for `x-score-app-key`: Android lets only the same hands replace it. Null: not known. */
    @Volatile
    var signer: String? = null
}
