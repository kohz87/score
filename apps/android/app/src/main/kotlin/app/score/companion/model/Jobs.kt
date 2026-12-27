package app.score.companion.model

import java.util.Collections
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** What is under way, so that unlinking can end all of it before anything is deleted: a job that goes on would write down again what just went. */
class Jobs(private val scope: CoroutineScope) {
    private val all = Collections.synchronizedSet(HashSet<Job>())

    fun launch(what: suspend CoroutineScope.() -> Unit): Job = scope.launch(block = what).also { job -> all += job; job.invokeOnCompletion { all -= job } }

    /** Also what one of them started in its last moment. */
    suspend fun end() { while (true) for (job in synchronized(all) { all.toList() }.ifEmpty { return }) { job.cancel(); job.join() } }
}
