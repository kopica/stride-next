package dev.stride.next.data

import kotlin.math.floor

/**
 * Minimal, zero-dependency RFC 8259 JSON parser & serializer for `:app`.
 *
 * Keeps config persistence 100% pure-JVM testable without relying on Android's
 * stubbed `org.json` implementation during unit tests, while producing standard
 * UTF-8 JSON for WebView bridges and on-disk storage.
 */
object JsonCodec {

    fun parse(text: String): Any? {
        val p = Parser(text)
        val value = p.parseValue()
        p.skipWs()
        if (!p.eof()) throw IllegalArgumentException("Unexpected trailing JSON at pos ${p.pos}")
        return value
    }

    @Suppress("UNCHECKED_CAST")
    fun parseObject(text: String): Map<String, Any?>? = try {
        parse(text) as? Map<String, Any?>
    } catch (_: Exception) {
        null
    }

    @Suppress("UNCHECKED_CAST")
    fun parseArray(text: String): List<Any?>? = try {
        parse(text) as? List<Any?>
    } catch (_: Exception) {
        null
    }

    fun stringify(value: Any?, indent: Int = 0): String {
        val sb = StringBuilder(256)
        writeValue(sb, value, indent, 0)
        return sb.toString()
    }

    private fun writeValue(sb: StringBuilder, value: Any?, indent: Int, depth: Int) {
        when (value) {
            null -> sb.append("null")
            is Boolean -> sb.append(if (value) "true" else "false")
            is Int -> sb.append(value)
            is Long -> sb.append(value)
            is Float -> {
                if (!value.isFinite()) sb.append("null")
                else writeDouble(sb, value.toDouble())
            }
            is Double -> {
                if (!value.isFinite()) sb.append("null")
                else writeDouble(sb, value)
            }
            is Number -> sb.append(value.toString())
            is String -> writeString(sb, value)
            is Map<*, *> -> writeObject(sb, value, indent, depth)
            is Iterable<*> -> writeArray(sb, value, indent, depth)
            is Array<*> -> writeArray(sb, value.asList(), indent, depth)
            else -> writeString(sb, value.toString())
        }
    }

    private fun writeDouble(sb: StringBuilder, d: Double) {
        if (d == floor(d) && d >= Long.MIN_VALUE.toDouble() && d <= Long.MAX_VALUE.toDouble()) {
            // Keep clean decimal form only when fractional, otherwise integer form
            val asLong = d.toLong()
            if (asLong.toDouble() == d) {
                sb.append(asLong)
                return
            }
        }
        sb.append(d.toString())
    }

    private fun writeString(sb: StringBuilder, s: String) {
        sb.append('"')
        for (ch in s) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> {
                    if (ch.code < 0x20) {
                        sb.append("\\u")
                        sb.append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        sb.append(ch)
                    }
                }
            }
        }
        sb.append('"')
    }

    private fun writeObject(sb: StringBuilder, map: Map<*, *>, indent: Int, depth: Int) {
        if (map.isEmpty()) {
            sb.append("{}")
            return
        }
        sb.append('{')
        var first = true
        for ((k, v) in map) {
            if (k == null) continue
            if (!first) sb.append(',')
            first = false
            if (indent > 0) {
                sb.append('\n')
                appendSpaces(sb, (depth + 1) * indent)
            }
            writeString(sb, k.toString())
            sb.append(if (indent > 0) ": " else ":")
            writeValue(sb, v, indent, depth + 1)
        }
        if (indent > 0) {
            sb.append('\n')
            appendSpaces(sb, depth * indent)
        }
        sb.append('}')
    }

    private fun writeArray(sb: StringBuilder, list: Iterable<*>, indent: Int, depth: Int) {
        val it = list.iterator()
        if (!it.hasNext()) {
            sb.append("[]")
            return
        }
        sb.append('[')
        var first = true
        while (it.hasNext()) {
            val v = it.next()
            if (!first) sb.append(',')
            first = false
            if (indent > 0) {
                sb.append('\n')
                appendSpaces(sb, (depth + 1) * indent)
            }
            writeValue(sb, v, indent, depth + 1)
        }
        if (indent > 0) {
            sb.append('\n')
            appendSpaces(sb, depth * indent)
        }
        sb.append(']')
    }

    private fun appendSpaces(sb: StringBuilder, n: Int) {
        for (i in 0 until n) sb.append(' ')
    }

    // --- Typed Map helpers ---

    fun Map<String, Any?>.str(key: String, default: String = ""): String =
        (this[key] as? String) ?: default

    fun Map<String, Any?>.bool(key: String, default: Boolean = false): Boolean = when (val v = this[key]) {
        is Boolean -> v
        is String -> v.equals("true", ignoreCase = true)
        else -> default
    }

    fun Map<String, Any?>.int(key: String, default: Int = 0): Int = when (val v = this[key]) {
        is Int -> v
        is Long -> v.toInt()
        is Double -> v.toInt()
        is Number -> v.toInt()
        is String -> v.toIntOrNull() ?: v.toDoubleOrNull()?.toInt() ?: default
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

    // --- Recursive-descent RFC 8259 parser ---

    private class Parser(private val src: String) {
        var pos = 0
            private set

        fun eof(): Boolean = pos >= src.length

        fun skipWs() {
            while (pos < src.length) {
                when (src[pos]) {
                    ' ', '\t', '\r', '\n' -> pos++
                    else -> return
                }
            }
        }

        fun parseValue(): Any? {
            skipWs()
            if (eof()) throw IllegalArgumentException("Unexpected end of JSON")
            return when (src[pos]) {
                '{' -> parseObj()
                '[' -> parseArr()
                '"' -> parseStr()
                't' -> parseLiteral("true", true)
                'f' -> parseLiteral("false", false)
                'n' -> parseLiteral("null", null)
                '-', in '0'..'9' -> parseNum()
                else -> throw IllegalArgumentException("Unexpected char '${src[pos]}' at $pos")
            }
        }

        private fun parseObj(): Map<String, Any?> {
            expect('{')
            skipWs()
            val out = LinkedHashMap<String, Any?>()
            if (peek('}')) {
                pos++
                return out
            }
            while (true) {
                skipWs()
                val key = parseStr()
                skipWs()
                expect(':')
                val value = parseValue()
                out[key] = value
                skipWs()
                when {
                    peek(',') -> pos++
                    peek('}') -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException("Expected ',' or '}' at $pos")
                }
            }
        }

        private fun parseArr(): List<Any?> {
            expect('[')
            skipWs()
            val out = ArrayList<Any?>()
            if (peek(']')) {
                pos++
                return out
            }
            while (true) {
                out.add(parseValue())
                skipWs()
                when {
                    peek(',') -> pos++
                    peek(']') -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException("Expected ',' or ']' at $pos")
                }
            }
        }

        private fun parseStr(): String {
            expect('"')
            val sb = StringBuilder()
            while (pos < src.length) {
                val c = src[pos++]
                when (c) {
                    '"' -> return sb.toString()
                    '\\' -> {
                        if (eof()) throw IllegalArgumentException("Unterminated escape at $pos")
                        when (val e = src[pos++]) {
                            '"' -> sb.append('"')
                            '\\' -> sb.append('\\')
                            '/' -> sb.append('/')
                            'b' -> sb.append('\b')
                            'f' -> sb.append('\u000C')
                            'n' -> sb.append('\n')
                            'r' -> sb.append('\r')
                            't' -> sb.append('\t')
                            'u' -> {
                                if (pos + 4 > src.length) throw IllegalArgumentException("Bad unicode escape at $pos")
                                val hex = src.substring(pos, pos + 4)
                                pos += 4
                                sb.append(hex.toInt(16).toChar())
                            }
                            else -> throw IllegalArgumentException("Invalid escape '\\$e' at $pos")
                        }
                    }
                    else -> sb.append(c)
                }
            }
            throw IllegalArgumentException("Unterminated JSON string")
        }

        private fun parseNum(): Number {
            val start = pos
            if (peek('-')) pos++
            if (eof()) throw IllegalArgumentException("Invalid number at $start")
            if (src[pos] == '0') {
                pos++
            } else if (src[pos] in '1'..'9') {
                while (pos < src.length && src[pos] in '0'..'9') pos++
            } else {
                throw IllegalArgumentException("Invalid number at $start")
            }
            var isFloat = false
            if (peek('.')) {
                isFloat = true
                pos++
                if (eof() || src[pos] !in '0'..'9') throw IllegalArgumentException("Invalid fraction at $pos")
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            if (peek('e') || peek('E')) {
                isFloat = true
                pos++
                if (peek('+') || peek('-')) pos++
                if (eof() || src[pos] !in '0'..'9') throw IllegalArgumentException("Invalid exponent at $pos")
                while (pos < src.length && src[pos] in '0'..'9') pos++
            }
            val raw = src.substring(start, pos)
            return if (isFloat) {
                raw.toDouble()
            } else {
                raw.toLongOrNull() ?: raw.toDouble()
            }
        }

        private fun parseLiteral(expected: String, result: Any?): Any? {
            if (!src.startsWith(expected, pos)) {
                throw IllegalArgumentException("Expected '$expected' at $pos")
            }
            pos += expected.length
            return result
        }

        private fun peek(c: Char): Boolean = pos < src.length && src[pos] == c

        private fun expect(c: Char) {
            if (eof() || src[pos] != c) {
                throw IllegalArgumentException("Expected '$c' at $pos")
            }
            pos++
        }
    }
}
