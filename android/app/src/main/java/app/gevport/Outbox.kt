package app.gevport

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.FileObserver
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.util.Log
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * What the server (android/server/device.mjs, in another process) leaves in a private folder:
 * `<id>.json` says what to do, `<id>.data` is a file to save where the user chooses.
 */
class Outbox(
    private val activity: Activity,
    private val folder: File,
    private val requestCode: Int,
    saved: Bundle?,
) {
    private class Save(val id: String, val name: String, val type: String)

    private val main = Handler(Looper.getMainLooper())
    private val waiting = ArrayDeque<Save>()
    private var started = false

    /** The file whose place is being chosen. Kept in the saved state: Android may end the app meanwhile. */
    private var choosing: String? = saved?.getString(STATE)

    @Suppress("DEPRECATION") // The File constructor needs Android 10.
    private val observer = object : FileObserver(folder.path, MOVED_TO) {
        override fun onEvent(event: Int, path: String?) {
            if (path != null && path.endsWith(".json")) main.post { read(path.removeSuffix(".json")) }
        }
    }

    init {
        folder.mkdirs()
        // Left over from an earlier run.
        folder.listFiles()?.filter { it.name != "$choosing.data" }?.forEach { it.delete() }
        observer.startWatching()
    }

    fun save(state: Bundle) = state.putString(STATE, choosing)

    fun onStart() {
        started = true
        chooseNext()
    }

    fun onStop() {
        started = false
    }

    fun close() = observer.stopWatching()

    private fun data(id: String) = File(folder, "$id.data")

    private fun read(id: String) {
        if (activity.isDestroyed) return
        try {
            UUID.fromString(id)
            val file = File(folder, "$id.json")
            val message = JSONObject(file.readText())
            file.delete()
            when (message.getString("kind")) {
                "save" -> {
                    waiting.add(Save(id, message.getString("name"), message.getString("type")))
                    chooseNext()
                }
                "share" -> share(message.getString("text"))
            }
        } catch (error: Exception) {
            Log.e(TAG, "Bad message $id", error)
        }
    }

    private fun share(text: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        if (started) activity.startActivity(Intent.createChooser(send, null))
    }

    /** One at a time, and only on screen: Android ignores a screen opened from the background. */
    private fun chooseNext() {
        if (!started || choosing != null) return
        val next = waiting.removeFirstOrNull() ?: return
        val create = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(next.type)
            .putExtra(Intent.EXTRA_TITLE, next.name)
        choosing = next.id
        try {
            @Suppress("DEPRECATION") // The replacement needs AndroidX.
            activity.startActivityForResult(create, requestCode)
        } catch (_: ActivityNotFoundException) {
            onPlaceChosen(null)
            toast(activity, R.string.save_failed)
        }
    }

    /** `place` is null when the user cancelled. */
    fun onPlaceChosen(place: Uri?) {
        val file = data(choosing ?: return)
        choosing = null
        if (place == null) {
            file.delete()
        } else {
            val context = activity.applicationContext
            Thread({ copy(context, file, place) }, "save").start()
        }
        chooseNext()
    }

    private fun copy(context: Context, file: File, place: Uri) {
        val message = try {
            val size = file.length()
            file.inputStream().use { input ->
                // "wt" also empties a file the user chose to replace.
                val output = context.contentResolver.openOutputStream(place, "wt")
                    ?: throw IOException("No output for the chosen place")
                output.use {
                    if (input.copyTo(it, 1 shl 16) != size) throw IOException("Copied only a part")
                }
            }
            R.string.saved
        } catch (error: Exception) {
            Log.e(TAG, "Not saved", error)
            // Do not leave a broken file behind.
            runCatching { DocumentsContract.deleteDocument(context.contentResolver, place) }
            R.string.save_failed
        }
        file.delete()
        main.post { toast(context, message) }
    }

    private fun toast(context: Context, message: Int) =
        Toast.makeText(context, message, Toast.LENGTH_SHORT).show()

    private companion object {
        const val TAG = "gev-outbox"
        const val STATE = "outbox.choosing"
    }
}
