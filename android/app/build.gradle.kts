import java.net.URI
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val repoRoot = rootProject.projectDir.parentFile
val payloadDir = layout.buildDirectory.dir("payload")
val payloadAssets = layout.buildDirectory.dir("payloadAssets")
val nodeDir = layout.buildDirectory.dir("node")

// A community Node.js 24 build for Android, pinned by hash. See README.md.
val nodeVersion = "24.22.1-0"
val nodeSha256 = "d6fd9f610fe5d81fede8f0d400c5a62723247725a19831835f15abf4f0604250"

// -PgevAbis=x86_64 builds for an emulator.
val abis = (findProperty("gevAbis") as String? ?: "arm64-v8a").split(",")

fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(1 shl 16)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

android {
    namespace = "app.gevport"
    compileSdk = 36
    ndkVersion = "27.3.13750724"

    defaultConfig {
        // A neutral name: the project's own is a trademark (docs/ANDROID-PORT-PLAN.md).
        applicationId = "app.gevport"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        ndk { abiFilters += abis }
        externalNativeBuild {
            cmake {
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DNODE_DIR=${nodeDir.get().asFile.absolutePath}",
                )
            }
        }
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
    }
    buildFeatures { buildConfig = true }
    externalNativeBuild { cmake { path = file("src/main/cpp/CMakeLists.txt") } }
    sourceSets["main"].jniLibs.srcDir(nodeDir.map { it.dir("bin") })
    sourceSets["main"].assets.srcDir(payloadAssets)
    androidResources { noCompress += "zip" }
    // Compressed, libnode takes a third of its 117 MB in the APK.
    packaging { jniLibs { useLegacyPackaging = true } }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

val fetchNode by tasks.registering {
    val out = nodeDir.get().asFile
    // -PgevNodeZip=/path uses a file already downloaded; its hash is checked too.
    val local = findProperty("gevNodeZip") as String?
    inputs.property("sha256", nodeSha256)
    outputs.dir(out)
    doLast {
        val zip = local?.let(::File) ?: temporaryDir.resolve("node.zip").also { target ->
            val name = "nodejs-mobile-android-$nodeVersion.zip"
            URI("https://github.com/fogtape/nodejs-mobile/releases/download/v$nodeVersion/$name")
                .toURL().openStream().use { input ->
                    target.outputStream().use { input.copyTo(it) }
                }
        }
        val actual = sha256(zip)
        check(actual == nodeSha256) { "Node archive hash is $actual, expected $nodeSha256" }
        sync {
            from(zipTree(zip)) { include("bin/**") }
            into(out)
        }
    }
}

val buildPayload by tasks.registering(Exec::class) {
    workingDir = repoRoot
    commandLine("node", "android/payload/build.mjs", payloadDir.get().asFile.path)
    inputs.files(
        fileTree(repoRoot) {
            include("src/**", "server/**", "build/**", "public/**", "config/**")
            include("index.html", "style.css", "package-lock.json")
            include("android/server/**", "android/payload/**")
        },
    )
    outputs.dir(payloadDir)
}

val zipPayload by tasks.registering(Zip::class) {
    from(buildPayload)
    archiveFileName.set("payload.zip")
    destinationDirectory.set(payloadAssets)
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
    val id = payloadAssets.get().file("payload.id").asFile
    outputs.file(id)
    doLast { id.writeText(sha256(archiveFile.get().asFile)) }
}

tasks.named("preBuild") { dependsOn(fetchNode, zipPayload) }
