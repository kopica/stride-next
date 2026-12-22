package dev.stride.next.data

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.math.BigDecimal
import kotlin.math.floor

/**
 * Thin `org.json` adapter for `:app` configuration persistence and WebView bridges.
 *
 * Uses Android's built-in `org.json` at runtime and `org.json:json` in JVM unit tests,
 * normalizing parsed decimals to `Double` and integers to `Long` consistently across both.
 */
object JsonCodec {

    fun parseObject(text: String): Map<String, Any?>? {
        val trimmed = text.trim()
        if (!trimmed.startsWith("{")) return null
        return try {
            val tok = JSONTokener(trimmed)
            val v = tok.nextValue()
            if (tok.nextClean() != '\u0000' || v !is JSONObject) return null
            @Suppress("UNCHECKED_CAST")
            unwrap(v) as? Map<String, Any?>
        } catch (_: Exception) {
            null
        }
    }

    fun parseArray(text: String): List<Any?>? {
        val trimmed = text.trim()
        if (!trimmed.startsWith("[")) return null
        return try {
            val tok = JSONTokener(trimmed)
            val v = tok.nextValue()
            if (tok.nextClean() != '\u0000' || v !is JSONArray) return null
            @Suppress("UNCHECKED_CAST")
            unwrap(v) as? List<Any?>
        } catch (_: Exception) {
            null
        }
    }

    fun stringify(value: Any?, indent: Int = 0): String = when (val w = wrap(value)) {
        is JSONObject -> if (indent > 0) w.toString(indent) else w.toString()
        is JSONArray -> if (indent > 0) w.toString(indent) else w.toString()
        JSONObject.NULL -> "null"
        is String -> JSONObject.quote(w)
        else -> w.toString()
    }

    private fun unwrap(v: Any?): Any? = when (v) {
        null, JSONObject.NULL -> null
        is JSONObject -> LinkedHashMap<String, Any?>().also { m ->
            val it = v.keys()
            while (it.hasNext()) {
                val k = it.next()
                m[k] = unwrap(v.opt(k))
            }
        }
        is JSONArray -> ArrayList<Any?>(v.length()).also { list ->
            for (i in 0 until v.length()) list.add(unwrap(v.opt(i)))
        }
        is Boolean, is String -> v
        is Double, is Float, is BigDecimal -> (v as Number).toDouble()
        is Number -> v.toLong()
        else -> v.toString()
    }

    private fun wrap(v: Any?): Any = when (v) {
        null -> JSONObject.NULL
        is Boolean, is Int, is Long, is String -> v
        is Float -> if (v.isFinite()) wrap(v.toDouble()) else JSONObject.NULL
        is Double -> {
            if (!v.isFinite()) JSONObject.NULL
            else if (v == floor(v) && v >= Long.MIN_VALUE.toDouble() && v <= Long.MAX_VALUE.toDouble() && v.toLong().toDouble() == v) v.toLong()
            else v
        }
        is Number -> v
        is Map<*, *> -> JSONObject().also { jo ->
            for ((k, item) in v) if (k != null) jo.put(k.toString(), wrap(item))
        }
        is Iterable<*> -> JSONArray().also { ja ->
            for (item in v) ja.put(wrap(item))
        }
        is Array<*> -> JSONArray().also { ja ->
            for (item in v) ja.put(wrap(item))
        }
        else -> v.toString()
    }

    // --- Typed Map helpers ---

    fun Map<String, Any?>.str(key: String, default: String = ""): String =
        (this[key] as? String) ?: default

    fun Map<String, Any?>.bool(key: String, default: Boolean = false): Boolean = when (val v = this[key]) {
        is Boolean -> v
        is String -> when {
            v.equals("true", ignoreCase = true) -> true
            v.equals("false", ignoreCase = true) -> false
            else -> default
        }
        else -> default
    }

    fun Map<String, Any?>.int(key: String, default: Int = 0): Int = when (val v = this[key]) {
        is Int -> v
        is Long -> if (v in Int.MIN_VALUE..Int.MAX_VALUE) v.toInt() else default
        is Double -> if (v.isFinite() && v >= Int.MIN_VALUE.toDouble() && v <= Int.MAX_VALUE.toDouble()) v.toInt() else default
        is Float -> if (v.isFinite() && v >= Int.MIN_VALUE.toFloat() && v <= Int.MAX_VALUE.toFloat()) v.toInt() else default
        is Number -> v.toInt()
        is String -> v.toIntOrNull()
            ?: v.toDoubleOrNull()?.takeIf { it.isFinite() && it >= Int.MIN_VALUE.toDouble() && it <= Int.MAX_VALUE.toDouble() }?.toInt()
            ?: default
        else -> default
    }

    fun Map<String, Any?>.dbl(key: String, default: Double = 0.0): Double = when (val v = this[key]) {
        is Double -> if (v.isFinite()) v else default
        is Float -> if (v.isFinite()) v.toDouble() else default
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull()?.takeIf { it.isFinite() } ?: default
        else -> default
    }

    @Suppress("UNCHECKED_CAST")
    fun Map<String, Any?>.obj(key: String): Map<String, Any?>? = this[key] as? Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    fun Map<String, Any?>.arr(key: String): List<Any?>? = this[key] as? List<Any?>
}
