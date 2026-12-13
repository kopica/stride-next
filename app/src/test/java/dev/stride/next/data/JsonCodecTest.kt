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
    }
}
