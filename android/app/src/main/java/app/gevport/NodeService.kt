package app.gevport

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import android.os.Process
import android.system.Os
import android.util.Log
import java.io.File
import java.security.SecureRandom

/** Runs the API server in the `:node` process for as long as the screen is bound to it. */
class NodeService : Service() {
    private external fun startNode(arguments: Array<String>, directory: String, logFile: String): Int

    override fun onCreate() {
        super.onCreate()
        val files = NodeFiles(this)
        // Gone before the screen connects, so it never reads an old token.
        files.ready.delete()
        files.log.delete()
        // Node's main thread needs a deep stack; Java threads get 1 MB.
        Thread(null, { run(files) }, "node", NODE_STACK_BYTES).start()
    }

    private fun run(files: NodeFiles) {
        try {
            files.unpack()
            val token = ByteArray(32).also { SecureRandom().nextBytes(it) }
                .joinToString("") { "%02x".format(it) }
            val temp = File(cacheDir, "node").apply { mkdirs() }
            mapOf(
                "GEV_ROOT" to files.root.path,
                "GEV_APP_TOKEN" to token,
                "GEV_APP_PORT" to PORT.toString(),
                "GEV_READY_FILE" to files.ready.path,
                "GEV_OUTBOX" to files.outbox.path,
                "HOME" to files.root.path,
                "TMPDIR" to temp.path,
                "NODE_COMPILE_CACHE" to File(temp, "compile").path,
            ).forEach { (name, value) -> Os.setenv(name, value, true) }
            System.loadLibrary("gevnode")
            val code = startNode(
                arrayOf("node", "--max-old-space-size=384", File(files.root, "server.mjs").path),
                files.root.path,
                files.log.path,
            )
            Log.e(TAG, "Node ended with $code")
        } catch (error: Throwable) {
            Log.e(TAG, "Node did not start", error)
            files.log.appendText("\n${error.stackTraceToString()}")
        }
        // The binding starts a new process.
        Process.killProcess(Process.myPid())
    }

    override fun onBind(intent: Intent?): IBinder = Binder()

    override fun onDestroy() {
        super.onDestroy()
        Process.killProcess(Process.myPid())
    }

    companion object {
        /** Fixed: another port is another web origin, without the saved settings. */
        const val PORT = 28417
        private const val TAG = "gev-node"
        private const val NODE_STACK_BYTES = 8L shl 20
    }
}
