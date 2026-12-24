package app.gevport

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject

/** One screen: a WebView on the app's own server, or why there is none. */
class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var files: NodeFiles
    private lateinit var frame: FrameLayout
    private lateinit var outbox: Outbox
    private var web: WebView? = null
    private var bound = false
    private var waitingSince = 0L
    private var quickFailures = 0
    private var chosenFiles: ValueCallback<Array<Uri>>? = null
    private var microphone: PermissionRequest? = null
    /** The page Back was last put to and when, until it answers. */
    private var backAsked: Pair<WebView, Long>? = null

    /** A video or photo the page shows full screen, above the page. */
    private var fullscreen: View? = null
    private var fullscreenEnded: WebChromeClient.CustomViewCallback? = null

    /** Text with a share link that arrived before the page could open it. */
    private var sharedText: String? = null

    private val poll = object : Runnable {
        override fun run() {
            val token = runCatching { files.ready.readText() }.getOrNull()
            when {
                !token.isNullOrEmpty() -> showApp(token)
                SystemClock.elapsedRealtime() - waitingSince > START_TIMEOUT_MS -> showFailure()
                else -> main.postDelayed(this, 200)
            }
        }
    }

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            waitingSince = SystemClock.elapsedRealtime()
            main.removeCallbacks(poll)
            main.post(poll)
        }

        override fun onServiceDisconnected(name: ComponentName) {
            // The server's process died. Android starts it again; give up if it keeps dying.
            main.removeCallbacks(poll)
            val lived = SystemClock.elapsedRealtime() - waitingSince
            quickFailures = if (lived < QUICK_FAILURE_MS) quickFailures + 1 else 1
            if (quickFailures >= MAX_QUICK_FAILURES) showFailure() else showStarting()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        files = NodeFiles(this)
        outbox = Outbox(this, files.outbox, REQUEST_SAVE, savedInstanceState)
        if (savedInstanceState == null) sharedText = sharedText(intent)
        frame = FrameLayout(this).apply { setBackgroundColor(BACKGROUND) }
        setContentView(frame)
        if (Build.VERSION.SDK_INT >= 30) keepClearOfSystemBars()
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(0) { goBack() }
        }
        start()
    }

    @SuppressLint("NewApi")
    private fun keepClearOfSystemBars() {
        window.setDecorFitsSystemWindows(false)
        frame.setOnApplyWindowInsetsListener { view, insets ->
            val space = insets.getInsets(
                WindowInsets.Type.systemBars() or
                    WindowInsets.Type.displayCutout() or
                    WindowInsets.Type.ime(),
            )
            view.setPadding(space.left, space.top, space.right, space.bottom)
            WindowInsets.CONSUMED
        }
    }

    private fun start() {
        showStarting()
        bound = bindService(Intent(this, NodeService::class.java), connection, Context.BIND_AUTO_CREATE)
        if (!bound) showFailure()
    }

    private fun stop() {
        main.removeCallbacks(poll)
        if (bound) unbindService(connection)
        bound = false
    }

    private fun show(view: View) {
        leaveFullscreen()
        web?.let {
            frame.removeView(it)
            it.destroy()
        }
        web = view as? WebView
        frame.removeAllViews()
        frame.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    private fun text(value: CharSequence, size: Float) = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(Color.WHITE)
        gravity = Gravity.CENTER
        setPadding(48, 24, 48, 24)
    }

    private fun showStarting() = show(text(getString(R.string.starting), 16f))

    private fun showFailure() {
        stop()
        val log = runCatching { files.log.readText().takeLast(6000) }.getOrDefault("")
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        column.addView(text(getString(R.string.failed), 18f))
        column.addView(
            Button(this).apply {
                setText(R.string.retry)
                setOnClickListener {
                    quickFailures = 0
                    start()
                }
            },
            WRAP_CONTENT,
            WRAP_CONTENT,
        )
        column.addView(
            Button(this).apply {
                setText(R.string.copy_log)
                setOnClickListener {
                    getSystemService(ClipboardManager::class.java)
                        .setPrimaryClip(ClipData.newPlainText("log", log))
                }
            },
            WRAP_CONTENT,
            WRAP_CONTENT,
        )
        column.addView(
            text(log, 11f).apply {
                gravity = Gravity.START
                setTextIsSelectable(true)
            },
        )
        show(ScrollView(this).apply { addView(column) })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showApp(token: String) {
        val view = WebView(this)
        view.setBackgroundColor(BACKGROUND)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
        }
        view.webViewClient = Client()
        view.webChromeClient = Chrome()
        view.setDownloadListener { _, _, _, _, _ -> toast(R.string.no_downloads) }
        show(view)
        CookieManager.getInstance().setCookie(
            ORIGIN,
            "$TOKEN_COOKIE=$token; Path=/; HttpOnly; SameSite=Strict",
        ) {
            val shared = sharedText
            sharedText = null
            view.loadUrl(if (shared == null) "$ORIGIN/" else openAddress(shared))
        }
    }

    /** The server finds the link in the text and answers with the page's address for it. */
    private fun openAddress(shared: String) =
        Uri.parse("$ORIGIN/android/open").buildUpon()
            .appendQueryParameter("text", shared.take(MAX_SHARED_TEXT)).build().toString()

    private fun sharedText(intent: Intent?): String? = when {
        intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0 -> null
        intent.action == Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
        intent.action == Intent.ACTION_VIEW -> intent.dataString
        else -> null
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openShared(sharedText(intent) ?: return)
    }

    private fun openShared(text: String) {
        val view = web
        if (view == null) {
            sharedText = text
            return
        }
        val quoted = JSONObject.quote(text.take(MAX_SHARED_TEXT))
        view.evaluateJavascript("window.__gevAndroid ? __gevAndroid.open($quoted) : null") { opened ->
            when (opened) {
                "true" -> Unit
                "false" -> toast(R.string.no_share_link)
                else -> if (view === web) view.loadUrl(openAddress(text))
            }
        }
    }

    private fun toast(message: Int) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun isOwn(uri: Uri) =
        uri.scheme == "http" && uri.host == "127.0.0.1" && uri.port == NodeService.PORT

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            // Embedded players keep their own frames; the page itself never leaves.
            if (!request.isForMainFrame || isOwn(uri)) return false
            if (uri.host == HOSTED && uri.path?.startsWith("/share/") == true) {
                openShared(uri.toString())
            } else if (uri.scheme in LINK_SCHEMES) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: ActivityNotFoundException) {
                    toast(R.string.no_app)
                }
            }
            return true
        }

        /** Android ended the page, usually for memory. Unhandled, that ends the app too. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === web) {
                showStarting()
                waitingSince = SystemClock.elapsedRealtime()
                main.postDelayed(poll, 1000)
            }
            return true
        }
    }

    private fun leaveFullscreen() {
        val view = fullscreen ?: return
        val ended = fullscreenEnded
        fullscreen = null
        fullscreenEnded = null
        frame.removeView(view)
        hideSystemBars(false)
        ended?.onCustomViewHidden()
    }

    private fun hideSystemBars(hidden: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val bars = WindowInsets.Type.systemBars()
            window.insetsController?.apply {
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (hidden) hide(bars) else show(bars)
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (!hidden) {
                View.SYSTEM_UI_FLAG_VISIBLE
            } else {
                View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            }
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreen != null) return callback.onCustomViewHidden()
            fullscreen = view
            fullscreenEnded = callback
            view.setBackgroundColor(Color.BLACK)
            view.keepScreenOn = true
            frame.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            hideSystemBars(true)
        }

        override fun onHideCustomView() = leaveFullscreen()

        override fun onPermissionRequest(request: PermissionRequest) {
            val audio = PermissionRequest.RESOURCE_AUDIO_CAPTURE
            if (!isOwn(request.origin) || audio !in request.resources) return request.deny()
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                return request.grant(arrayOf(audio))
            }
            microphone?.deny()
            microphone = request
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_MICROPHONE)
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (microphone === request) microphone = null
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            chosenFiles?.onReceiveValue(null)
            chosenFiles = callback
            // Any type: Android does not know most map file extensions.
            val pick = Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(
                    Intent.EXTRA_ALLOW_MULTIPLE,
                    params.mode == FileChooserParams.MODE_OPEN_MULTIPLE,
                )
            try {
                startActivityForResult(pick, REQUEST_FILES)
            } catch (_: ActivityNotFoundException) {
                chosenFiles = null
                return false
            }
            return true
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        if (code != REQUEST_MICROPHONE) return
        val request = microphone ?: return
        microphone = null
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        } else {
            request.deny()
        }
    }

    @Deprecated("The replacement needs AndroidX")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (code == REQUEST_SAVE) return outbox.onPlaceChosen(data?.data.takeIf { result == RESULT_OK })
        if (code != REQUEST_FILES) return
        val several = data?.clipData
        val uris = when {
            result != RESULT_OK -> null
            several != null -> Array(several.itemCount) { several.getItemAt(it).uri }
            else -> data?.data?.let { arrayOf(it) }
        }
        chosenFiles?.onReceiveValue(uris)
        chosenFiles = null
    }

    /** Back closes the top open surface (android/server/pageBack.mjs), else leaves the app running behind. */
    private fun goBack() {
        if (fullscreen != null) return leaveFullscreen()
        val view = web ?: return leave()
        val now = SystemClock.uptimeMillis()
        val asked = backAsked
        if (asked != null && asked.first === view) {
            // A busy page still closes its surface, late. Leaving on its behalf would do both, so
            // only another press leaves a page that does not answer: the user is never trapped.
            if (now - asked.second >= BACK_PATIENCE_MS) leave()
            return
        }
        val question = view to now
        backAsked = question
        view.evaluateJavascript("window.__gevAndroid?.back() === true") { closed ->
            if (backAsked === question) {
                backAsked = null
                if (closed != "true") leave()
            }
        }
    }

    private fun leave() {
        backAsked = null
        moveTaskToBack(true)
    }

    @Deprecated("Android 12 and older")
    override fun onBackPressed() = goBack()

    override fun onStart() {
        super.onStart()
        outbox.onStart()
        web?.onResume()
    }

    override fun onResume() {
        super.onResume()
        // A press from before the user left must not send them away again, nor count as the first
        // of two when they press Back now.
        backAsked = null
    }

    override fun onStop() {
        outbox.onStop()
        web?.onPause()
        super.onStop()
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        outbox.save(state)
    }

    override fun onDestroy() {
        stop()
        backAsked = null
        outbox.close()
        web?.destroy()
        web = null
        super.onDestroy()
    }

    private companion object {
        const val ORIGIN = "http://127.0.0.1:${NodeService.PORT}"

        /** The name in android/server/httpApp.mjs. */
        const val TOKEN_COOKIE = "gev_app"
        const val START_TIMEOUT_MS = 180_000L
        const val QUICK_FAILURE_MS = 30_000L
        const val MAX_QUICK_FAILURES = 3
        const val REQUEST_FILES = 1
        const val REQUEST_MICROPHONE = 2
        const val REQUEST_SAVE = 3
        const val BACK_PATIENCE_MS = 1500L
        const val MAX_SHARED_TEXT = 8000

        /** HOSTED_ORIGIN in android/server/pageLinks.mjs. */
        const val HOSTED = "app.godseyeview.ai"
        val BACKGROUND = Color.rgb(10, 10, 15)
        val LINK_SCHEMES = setOf("https", "http", "mailto", "geo")
    }
}
