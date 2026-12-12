plugins {
    id("org.jetbrains.kotlin.jvm")
    id("maven-publish")
}

group = "dev.stride"
version = "1.0.0"

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
    withSourcesJar()
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

tasks.test {
    testLogging {
        events("passed", "failed", "skipped")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
        showStandardStreams = true
    }
}

publishing {
    publications {
        create<MavenPublication>("release") {
            groupId = "dev.stride"
            artifactId = "treadmill-engine"
            version = "1.0.0"
            from(components["java"])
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
