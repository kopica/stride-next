import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// « Test développeur » traceability: every lab report records which commit and which exact
// :engine source fingerprint was physically tested (so a candidate can be promoted safely).
fun gitOut(vararg args: String): String = try {
    val p = ProcessBuilder(listOf("git") + args).directory(rootDir).redirectErrorStream(true).start()
    val out = p.inputStream.bufferedReader().readText().trim()
    if (p.waitFor() == 0) out else ""
} catch (_: Exception) { "" }

val gitCommit: String = gitOut("rev-parse", "--short", "HEAD").ifEmpty { "unknown" }
val gitDirty: Boolean = gitOut("status", "--porcelain", "--", ".").isNotEmpty()
val engineHash: String = run {
    val md = MessageDigest.getInstance("SHA-256")
    rootProject.file("engine/src/main").walkTopDown().filter { it.isFile }
        .sortedBy { it.invariantSeparatorsPath }
        .forEach { f ->
            md.update(f.relativeTo(rootDir).invariantSeparatorsPath.toByteArray())
            md.update(f.readText().replace("\r\n", "\n").toByteArray())
        }
    md.digest().joinToString("") { "%02x".format(it) }.take(12)
}

android {
    namespace = "dev.stride.next"
    compileSdk = 34

    buildFeatures { buildConfig = true }

    defaultConfig {
        applicationId = "dev.stride.next"
        minSdk = 24
        targetSdk = 28
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "GIT_COMMIT", "\"$gitCommit\"")
        buildConfigField("boolean", "GIT_DIRTY", gitDirty.toString())
        buildConfigField("String", "ENGINE_HASH", "\"$engineHash\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    lint {
        disable += "ExpiredTargetSdkVersion"
        disable += "MissingPermission"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// Hardware safety gate: no APK can be built unless 100% of the pure-JVM engine
// protocol, quirk, and safety-invariant test suite passes.
tasks.matching { it.name == "preBuild" }.configureEach {
    dependsOn(":engine:test")
}

dependencies {
    implementation(project(":core-android"))
    testImplementation("junit:junit:4.13.2")
}
