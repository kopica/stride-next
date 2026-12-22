package dev.stride.next.data

import dev.stride.next.data.JsonCodec.arr
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.dbl
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.obj
import dev.stride.next.data.JsonCodec.str
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class JsonCodecTest {

    @Test
    fun roundTripNestedTypesAndFrenchAccents() {
        val input = linkedMapOf<String, Any?>(
            "name" to "Éve \"l'athlète\" \\ côté",
            "active" to true,
            "count" to 42,
            "speed" to 4.75,
            "empty" to null,
            "tags" to listOf("fr", "km/h", "ligne1\nligne2\tfin"),
            "nested" to linkedMapOf("a" to 1, "b" to false),
        )
        val raw = JsonCodec.stringify(input, indent = 2)
        val parsed = JsonCodec.parseObject(raw)
        assertNotNull(parsed)
        parsed!!
        assertEquals("Éve \"l'athlète\" \\ côté", parsed.str("name"))
        assertTrue(parsed.bool("active"))
        assertEquals(42, parsed.int("count"))
        assertEquals(4.75, parsed.dbl("speed"), 1e-6)
        assertNull(parsed["empty"])
        assertEquals(listOf("fr", "km/h", "ligne1\nligne2\tfin"), parsed.arr("tags"))
        assertEquals(1, parsed.obj("nested")?.int("a"))
        assertEquals(false, parsed.obj("nested")?.bool("b"))
    }

    @Test
    fun parsesUnicodeEscapesAndRejectsMalformedJson() {
        val parsed = JsonCodec.parseObject("""{"hello":"\u00c9t\u00e9","neg":-3.5e1}""")
        assertNotNull(parsed)
        assertEquals("Été", parsed!!.str("hello"))
        assertEquals(-35.0, parsed.dbl("neg"), 1e-6)

        assertNull(JsonCodec.parseObject("{not valid"))
        assertNull(JsonCodec.parseObject("[1, 2, 3]"))
        assertNull(JsonCodec.parseArray("""{"a":1}"""))
        assertNull(JsonCodec.parseObject("""{"a":1} trailing"""))
        assertNull(JsonCodec.parseArray("""[1,2] trailing"""))
    }

    @Test
    fun parsesArraysHandlesNonFiniteAndTypedHelpersRespectDefaults() {
        val arr = JsonCodec.parseArray("""[1, "two", true, null, {"k":3.5}]""")
        assertNotNull(arr)
        assertEquals(5, arr!!.size)
        assertEquals(1L, arr[0])
        assertEquals("two", arr[1])

        // Non-finite numbers stringify to null, integral doubles round-trip cleanly
        val encoded = JsonCodec.stringify(
            linkedMapOf(
                "nan" to Double.NaN,
                "inf" to Double.POSITIVE_INFINITY,
                "whole" to 3.0,
                "ts" to 1_760_000_000_000L,
            )
        )
        val decoded = JsonCodec.parseObject(encoded)!!
        assertNull(decoded["nan"])
        assertNull(decoded["inf"])
        assertEquals(3.0, decoded.dbl("whole"), 1e-6)
        assertEquals(1_760_000_000_000L, decoded["ts"])

        // Typed helpers handle NaN, overflow, and invalid boolean strings safely
        val edge = linkedMapOf<String, Any?>(
            "nanDbl" to Double.NaN,
            "infStr" to "Infinity",
            "hugeLong" to Long.MAX_VALUE,
            "badBool" to "maybe",
            "falseBool" to "FALSE",
            "trueBool" to "True",
        )
        assertEquals(7, edge.int("nanDbl", 7))
        assertEquals(7, edge.int("infStr", 7))
        assertEquals(7, edge.int("hugeLong", 7))
        assertEquals(true, edge.bool("badBool", default = true))
        assertEquals(false, edge.bool("badBool", default = false))
        assertEquals(false, edge.bool("falseBool", default = true))
        assertEquals(true, edge.bool("trueBool", default = false))
    }
}
