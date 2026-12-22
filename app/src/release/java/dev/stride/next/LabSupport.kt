package dev.stride.next

import android.app.Activity
import android.content.Intent
import android.webkit.WebView
import dev.stride.next.core.TreadmillBox
import dev.stride.next.session.SessionCoordinator

/** No-op stub for release builds: `PhysicalLab` is compiled into `app/src/debug` only. */
class LabSupport(
    @Suppress("UNUSED_PARAMETER") activity: Activity,
    @Suppress("UNUSED_PARAMETER") box: TreadmillBox,
    @Suppress("UNUSED_PARAMETER") coordinator: SessionCoordinator,
    @Suppress("UNUSED_PARAMETER") buildMetadata: () -> Map<String, Any?>,
) {
    fun attach(web: WebView, initialIntent: Intent?) {}
    fun onNewIntent(intent: Intent?, web: WebView?) {}
    fun detach(web: WebView?) {}
}
