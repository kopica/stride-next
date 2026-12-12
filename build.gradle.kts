import java.security.MessageDigest

plugins {
    id("com.android.application") version "8.5.2" apply false
    id("com.android.library") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
    id("org.jetbrains.kotlin.jvm") version "1.9.24" apply false
}

// ============================================================================
// Frozen Treadmill Box Seal (`core.lock`)
// Covers :engine (main + test + build) and :core-android (main + build).
// Intentionally provides NO automatic `updateCoreLock` task so an AI agent
// refurbishing `:app` cannot re-seal modified hardware/safety code.
// ============================================================================
fun computeFrozenBoxHash(): String {
    val protectedRoots = listOf(
        "engine/src/main",
        "engine/src/test",
        "engine/build.gradle.kts",
        "core-android/src/main",
        "core-android/build.gradle.kts",
    )
    val files = protectedRoots
        .map { rootProject.file(it) }
        .flatMap { target ->
            when {
                !target.exists() -> emptyList()
                target.isFile -> listOf(target)
                else -> target.walkTopDown().filter { it.isFile }.toList()
            }
        }
        .distinctBy { it.relativeTo(rootDir).invariantSeparatorsPath }
        .sortedBy { it.relativeTo(rootDir).invariantSeparatorsPath }

    val md = MessageDigest.getInstance("SHA-256")
    for (f in files) {
        val rel = f.relativeTo(rootDir).invariantSeparatorsPath
        md.update("$rel\n".toByteArray(Charsets.UTF_8))
        val normalized = f.readText(Charsets.UTF_8).replace("\r\n", "\n")
        md.update(normalized.toByteArray(Charsets.UTF_8))
        md.update("\n".toByteArray(Charsets.UTF_8))
    }
    return md.digest().joinToString("") { "%02x".format(it) }
}

val verifyCoreLock = tasks.register("verifyCoreLock") {
    group = "verification"
    description = "Verifies that :engine and :core-android match the approved core.lock seal."
    doLast {
        val lockFile = rootProject.file("core.lock")
        if (!lockFile.exists()) {
            throw GradleException("Missing core.lock! The Frozen Treadmill Box seal is required to build.")
        }
        val locked = lockFile.readLines(Charsets.UTF_8)
            .map { it.trim() }
            .firstOrNull { it.startsWith("sha256=") }
            ?.removePrefix("sha256=")
            ?.trim()
            .orEmpty()
        val actual = computeFrozenBoxHash()
        if (locked.isEmpty() || locked != actual) {
            throw GradleException(
                "FROZEN TREADMILL BOX SEAL BROKEN (core.lock mismatch)!\n" +
                    "  Approved : $locked\n" +
                    "  Computed : $actual\n" +
                    "UI work must remain strictly inside app/. Revert changes to engine/ and core-android/."
            )
        }
    }
}

subprojects {
    tasks.matching { it.name == "preBuild" || it.name == "compileKotlin" }.configureEach {
        dependsOn(verifyCoreLock)
    }
}
