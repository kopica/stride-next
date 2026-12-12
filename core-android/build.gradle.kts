import java.security.MessageDigest

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("maven-publish")
}

group = "dev.stride"
version = "1.0.0"

fun sha256Dirs(vararg relDirs: String): String {
    val md = MessageDigest.getInstance("SHA-256")
    relDirs.map { rootProject.file(it) }
        .filter { it.exists() }
        .flatMap { dir -> dir.walkTopDown().filter { it.isFile }.toList() }
        .sortedBy { it.relativeTo(rootDir).invariantSeparatorsPath }
        .forEach { f ->
            md.update(f.relativeTo(rootDir).invariantSeparatorsPath.toByteArray())
            md.update(f.readText().replace("\r\n", "\n").toByteArray())
        }
    return md.digest().joinToString("") { "%02x".format(it) }.take(12)
}

val engineHash: String = sha256Dirs("engine/src/main")
val coreHash: String = sha256Dirs("engine/src/main", "core-android/src/main")

android {
    namespace = "dev.stride.next.core"
    compileSdk = 34

    buildFeatures { buildConfig = true }

    defaultConfig {
        minSdk = 24
        buildConfigField("String", "ENGINE_HASH", "\"$engineHash\"")
        buildConfigField("String", "CORE_HASH", "\"$coreHash\"")
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
        }
    }

    lint {
        disable += "MissingPermission"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

// Hardware safety gate: :core-android cannot be built unless 100% of :engine tests pass.
tasks.matching { it.name == "preBuild" }.configureEach {
    dependsOn(":engine:test")
}

dependencies {
    api(project(":engine"))
    testImplementation("junit:junit:4.13.2")
}

afterEvaluate {
    publishing {
        publications {
            create<MavenPublication>("release") {
                groupId = "dev.stride"
                artifactId = "treadmill-box"
                version = "1.0.0"
                from(components["release"])
            }
        }
        repositories {
            maven {
                name = "LocalBoxRepo"
                url = uri(rootProject.layout.buildDirectory.dir("box-repo"))
            }
            val ghRepo = System.getenv("GITHUB_REPOSITORY")
            if (!ghRepo.isNullOrBlank()) {
                maven {
                    name = "GitHubPackages"
                    url = uri("https://maven.pkg.github.com/$ghRepo")
                    credentials {
                        username = System.getenv("GITHUB_ACTOR") ?: ""
                        password = System.getenv("GITHUB_TOKEN") ?: ""
                    }
                }
            }
        }
    }
}
