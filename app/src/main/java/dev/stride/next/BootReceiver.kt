package dev.stride.next

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Automatically launches STRIDE Next on console boot after a power cycle.
 *
 * Works alongside `.HomeAlias` (enabled by default in AndroidManifest.xml) and
 * `MainActivity` (`launchMode="singleTask"`) so only a single instance runs.
 */
class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != "android.intent.action.QUICKBOOT_POWERON" &&
            action != "com.htc.intent.action.QUICKBOOT_POWERON") return

        Log.i(MainActivity.TAG, "boot: $action — starting STRIDE Next")
        try {
            context.startActivity(
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        } catch (e: Exception) {
            Log.e(MainActivity.TAG, "boot: could not start STRIDE Next", e)
        }
    }
}
