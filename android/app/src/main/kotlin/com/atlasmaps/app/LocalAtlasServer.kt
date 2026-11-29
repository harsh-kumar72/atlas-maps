package com.atlasmaps.app

import android.content.res.AssetManager
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight embedded HTTP loopback server inside the Android app so
 * Atlas Maps assets, ES modules, localStorage, and allowlisted /api/proxy
 * geospatial requests work identically to the desktop/web build.
 */
class LocalAtlasServer(private val assets: AssetManager) {
    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()

    var port: Int = 0
        private set

    fun start(): Int {
        if (running.get()) return port
        val sock = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        serverSocket = sock
        port = sock.localPort
        running.set(true)

        pool.execute {
            while (running.get()) {
                try {
                    val client = sock.accept()
                    pool.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }
        return port
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            sock.soTimeout = 20_000
            val input = BufferedInputStream(sock.getInputStream())
            val headerBytes = readHeaders(input) ?: return
            val headerText = String(headerBytes, StandardCharsets.UTF_8)
            val lines = headerText.split("\r\n")
            if (lines.isEmpty()) return
            val reqParts = lines[0].split(" ")
            if (reqParts.size < 2) return

            val method = reqParts[0].uppercase()
            val fullPath = reqParts[1]
            var contentLength = 0
            var contentType = "application/json"
            for (line in lines.drop(1)) {
                val idx = line.indexOf(':')
                if (idx > 0) {
                    val name = line.substring(0, idx).trim().lowercase()
                    val value = line.substring(idx + 1).trim()
                    if (name == "content-length") contentLength = value.toIntOrNull() ?: 0
                    if (name == "content-type") contentType = value
                }
            }

            val body = if (contentLength > 0 && contentLength <= 4 * 1024 * 1024) {
                val buf = ByteArray(contentLength)
                var read = 0
                while (read < contentLength) {
                    val n = input.read(buf, read, contentLength - read)
                    if (n < 0) break
                    read += n
                }
                buf.copyOf(read)
            } else {
                ByteArray(0)
            }

            val qIdx = fullPath.indexOf('?')
            val path = if (qIdx >= 0) fullPath.substring(0, qIdx) else fullPath
            val query = if (qIdx >= 0) fullPath.substring(qIdx + 1) else ""

            val out = sock.getOutputStream()
            when {
                path == "/api/health" -> {
                    sendResponse(
                        out,
                        200,
                        "application/json; charset=utf-8",
                        """{"status":"ok","app":"Atlas Maps Android"}""".toByteArray(StandardCharsets.UTF_8)
                    )
                }
                path == "/api/locate" -> {
                    handleLocate(out)
                }
                path == "/api/proxy" -> {
                    handleProxy(out, method, query, contentType, body)
                }
                else -> {
                    serveAsset(out, path)
                }
            }
        }
    }

    private fun handleLocate(out: java.io.OutputStream) {
        try {
            val conn = (URL("https://ipwho.is/").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5_000
                readTimeout = 6_000
                setRequestProperty("User-Agent", "AtlasMaps-Android/1.0 (+https://localhost)")
            }
            val code = conn.responseCode
            val raw = if (code in 200..299) conn.inputStream.use { it.readBytes() } else ByteArray(0)
            val jsonStr = String(raw, StandardCharsets.UTF_8)
            val obj = org.json.JSONObject(jsonStr)
            if (!obj.optBoolean("success", false)) {
                sendResponse(out, 503, "application/json", """{"error":"IP geolocation unavailable"}""".toByteArray())
                return
            }
            val lat = obj.getDouble("latitude")
            val lng = obj.getDouble("longitude")
            val payload = org.json.JSONObject().apply {
                put("lat", lat)
                put("lng", lng)
                put("accuracy_m", 5000.0)
                put("city", obj.optString("city", ""))
                put("region", obj.optString("region", ""))
                put("country", obj.optString("country", ""))
                put("source", "Approximate IP Location (ipwho.is)")
                put("approximate", true)
            }
            sendResponse(out, 200, "application/json; charset=utf-8", payload.toString().toByteArray(StandardCharsets.UTF_8))
        } catch (e: Exception) {
            sendResponse(out, 503, "application/json", """{"error":"Locate unavailable"}""".toByteArray())
        }
    }

    private fun handleProxy(
        out: java.io.OutputStream,
        method: String,
        query: String,
        contentType: String,
        body: ByteArray
    ) {
        val targetUrl = extractQueryParam(query, "url")
        if (targetUrl.isNullOrBlank()) {
            sendResponse(out, 400, "application/json", """{"error":"Missing url"}""".toByteArray())
            return
        }
        try {
            val parsed = URL(targetUrl)
            val host = parsed.host.lowercase()
            if (parsed.protocol != "https" || host !in ALLOWED_HOSTS) {
                sendResponse(out, 400, "application/json", """{"error":"Host not allowlisted"}""".toByteArray())
                return
            }
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = if (method == "POST") "POST" else "GET"
                connectTimeout = 15_000
                readTimeout = 25_000
                setRequestProperty("User-Agent", "AtlasMaps-Android/1.0 (+https://localhost)")
                setRequestProperty("Accept", "application/json, text/plain, */*")
                if (method == "POST") {
                    doOutput = true
                    setRequestProperty("Content-Type", contentType)
                    outputStream.use { it.write(body) }
                }
            }
            val code = conn.responseCode
            val respCt = conn.contentType ?: "application/json"
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respBytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            sendResponse(out, code, respCt, respBytes)
        } catch (e: Exception) {
            val msg = (e.message ?: "Proxy error").replace("\"", "'")
            sendResponse(out, 502, "application/json", """{"error":"$msg"}""".toByteArray())
        }
    }

    private fun serveAsset(out: java.io.OutputStream, rawPath: String) {
        val clean = rawPath.trimStart('/').let { if (it.isEmpty()) "index.html" else it }
        if (clean.contains("..")) {
            sendResponse(out, 403, "text/plain", "Forbidden".toByteArray())
            return
        }
        val assetPath = "static/$clean"
        try {
            val bytes = assets.open(assetPath).use { it.readBytes() }
            sendResponse(out, 200, mimeTypeFor(clean), bytes)
        } catch (_: Exception) {
            sendResponse(out, 404, "text/plain", "Not Found".toByteArray())
        }
    }

    private fun sendResponse(
        out: java.io.OutputStream,
        status: Int,
        contentType: String,
        body: ByteArray
    ) {
        val reason = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            403 -> "Forbidden"
            404 -> "Not Found"
            else -> "Error"
        }
        val headers = (
            "HTTP/1.1 $status $reason\r\n" +
                "Content-Type: $contentType\r\n" +
                "Content-Length: ${body.size}\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n\r\n"
            ).toByteArray(StandardCharsets.UTF_8)
        out.write(headers)
        out.write(body)
        out.flush()
    }

    private fun readHeaders(input: InputStream): ByteArray? {
        val buf = ByteArrayOutputStream()
        var state = 0
        while (buf.size() < 65_536) {
            val b = input.read()
            if (b == -1) return null
            buf.write(b)
            state = when {
                (state == 0 || state == 2) && b == '\r'.code -> state + 1
                (state == 1 || state == 3) && b == '\n'.code -> state + 1
                else -> if (b == '\r'.code) 1 else 0
            }
            if (state == 4) return buf.toByteArray()
        }
        return null
    }

    private fun extractQueryParam(query: String, key: String): String? {
        for (pair in query.split("&")) {
            val eq = pair.indexOf('=')
            if (eq > 0 && pair.substring(0, eq) == key) {
                return URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
            }
        }
        return null
    }

    private fun mimeTypeFor(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".js") -> "application/javascript; charset=utf-8"
        path.endsWith(".css") -> "text/css; charset=utf-8"
        path.endsWith(".json") -> "application/json; charset=utf-8"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        else -> "application/octet-stream"
    }

    companion object {
        private val ALLOWED_HOSTS = setOf(
            "nominatim.openstreetmap.org",
            "photon.komoot.io",
            "valhalla1.openstreetmap.de",
            "router.project-osrm.org",
            "overpass-api.de",
            "overpass.private.coffee",
            "api.open-meteo.com",
            "api.panoramax.xyz",
            "commons.wikimedia.org",
            "en.wikipedia.org",
            "api.tomtom.com",
            "ipwho.is",
            "ipapi.co"
        )
    }
}
