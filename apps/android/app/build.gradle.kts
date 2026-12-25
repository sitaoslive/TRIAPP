import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val triApiBaseUrl = providers.gradleProperty("TRI_API_BASE_URL").orElse("https://trinityai.studio").get()
val triUri = URI(triApiBaseUrl)
require(triUri.scheme == "https" && triUri.host != null && triUri.userInfo == null &&
    triUri.query == null && triUri.fragment == null && triUri.path.orEmpty() in listOf("", "/") &&
    triUri.port in listOf(-1, 443)) { "TRI_API_BASE_URL must be an HTTPS origin" }

android {
    namespace = "studio.trinityai.tri"
    compileSdk = 37
    compileSdkMinor = 2

    defaultConfig {
        applicationId = "studio.trinityai.tri"
        minSdk = 26
        targetSdk = 35
        buildConfigField("String", "TRI_API_BASE_URL", "\""+triApiBaseUrl.trimEnd('/')+"\"")
        versionCode = 2
        versionName = "0.2.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions {
            jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui-tooling-preview")
    // C-015: WorkManager offline sync, BiometricPrompt gate, FCM (inert
    // without owner google-services.json — no google-services plugin applied).
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    // FragmentActivity is used directly (MainActivity + BiometricPrompt) and
    // must extend ComponentActivity for activity-compose setContent; declare
    // it explicitly instead of relying on biometric's transitive version.
    implementation("androidx.fragment:fragment-ktx:1.8.5")
    implementation("androidx.biometric:biometric:1.1.0")
    implementation("com.google.firebase:firebase-messaging:26.0.3")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation(platform("androidx.compose:compose-bom:2026.12.00"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
