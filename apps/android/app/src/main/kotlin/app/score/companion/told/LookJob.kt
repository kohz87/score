package app.score.companion.told

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import app.score.companion.CompanionApp
import app.score.companion.core.keep.Way
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** "Now and then": a short look when Android finds it a good time, at most every quarter of an hour. Beside the service it is the net under it. */
class LookJob : JobService() {
    private var looking: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val app = application as CompanionApp
        looking = CoroutineScope(Dispatchers.IO).launch {
            try {
                // Android may have ended the service, and lets it start again only at times.
                if (app.wayNow() == Way.AT_ONCE) StayService.start(app)
                app.telling.lookOnce()
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    /** The network went, or the time is over. The next one comes by itself. */
    override fun onStopJob(params: JobParameters): Boolean {
        looking?.cancel()
        return false
    }

    companion object {
        private const val ID = 1
        private const val EVERY_MS = 15 * 60_000L

        fun plan(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            // Planning it anew would begin its time anew.
            if (jobs.getPendingJob(ID) == null) jobs.schedule(
                JobInfo.Builder(ID, ComponentName(context, LookJob::class.java)).setPeriodic(EVERY_MS).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build(),
            )
        }

        fun cancel(context: Context) = context.getSystemService(JobScheduler::class.java).cancel(ID)
    }
}
