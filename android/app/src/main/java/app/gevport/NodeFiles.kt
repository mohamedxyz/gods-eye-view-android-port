package app.gevport

import android.content.Context
import java.io.File
import java.io.IOException
import java.util.zip.ZipInputStream

/** The files both processes agree on. All are private to the app. */
class NodeFiles(context: Context) {
    private val base = context.noBackupFilesDir
    private val assets = context.assets

    /** The server's working directory: the unpacked payload, saved keys and caches. */
    val root = File(base, "runtime")

    /** Holds the launch token once the server listens. */
    val ready = File(base, "server.ready")
    val log = File(base, "server.log")

    /** Files to save and links to share, on their way from the server to the screen. */
    val outbox = File(base, "outbox")
    private val marker = File(base, "runtime.id")

    /** Unpacks the payload if this version's is not there. The marker is written last. */
    fun unpack() {
        val id = assets.open("payload.id").use { it.readBytes().decodeToString().trim() }
        if (marker.exists() && marker.readText() == id) return
        marker.delete()
        root.mkdirs()
        root.listFiles()?.filterNot { it.name in KEPT }?.forEach { it.deleteRecursively() }
        val inside = root.canonicalPath + File.separator
        ZipInputStream(assets.open("payload.zip").buffered(1 shl 16)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val target = File(root, entry.name)
                if (!(target.canonicalPath + File.separator).startsWith(inside)) {
                    throw IOException("Bad payload path ${entry.name}")
                }
                if (entry.isDirectory) {
                    target.mkdirs()
                } else {
                    target.parentFile?.mkdirs()
                    target.outputStream().use { zip.copyTo(it, 1 shl 16) }
                }
            }
        }
        marker.writeText(id)
    }

    private companion object {
        /** What an app update must not remove. */
        val KEPT = setOf(".env", ".gev-cache", ".gev-logs")
    }
}
