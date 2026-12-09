plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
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
    implementation(project(":engine"))
    testImplementation("junit:junit:4.13.2")
}
