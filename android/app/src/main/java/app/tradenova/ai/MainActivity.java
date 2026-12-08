package app.tradenova.ai;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

public class MainActivity extends Activity {
    private static final int REQ_FILE = 2001;
    private static final String LOCAL_SERVER_URL = "http://127.0.0.1:4700/";
    private static final String ASSET_ORIGIN = "https://tradenova.local/";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0b0e14"));
        getWindow().setNavigationBarColor(Color.parseColor("#131722"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b0e14"));
        // Android 15 (SDK 35) Safe-Area Insets so status bar clock/battery NEVER overlaps top bar
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                v.setPadding(
                    insets.getSystemWindowInsetLeft(),
                    insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(),
                    insets.getSystemWindowInsetBottom()
                );
            }
            return insets;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b0e14"));
        webView.clearCache(true);
        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);
        ws.setAllowFileAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setSupportZoom(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        webView.addJavascriptInterface(new DeltaBridge(), "TradeNovaNative");

        webView.setWebViewClient(new WebViewClient() {
            private String mimeFor(String path) {
                if (path.endsWith(".html")) return "text/html";
                if (path.endsWith(".js")) return "application/javascript";
                if (path.endsWith(".css")) return "text/css";
                if (path.endsWith(".json")) return "application/json";
                if (path.endsWith(".svg")) return "image/svg+xml";
                if (path.endsWith(".png")) return "image/png";
                return "text/plain";
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("tradenova.local".equals(uri.getHost())) {
                    String path = uri.getPath();
                    if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
                    String assetPath = "www" + path;
                    try {
                        InputStream is = getAssets().open(assetPath);
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Access-Control-Allow-Origin", "*");
                        headers.put("Cache-Control", "no-store");
                        return new WebResourceResponse(mimeFor(path), "UTF-8", 200, "OK", headers, is);
                    } catch (Exception ignored) {}
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String u = request.getUrl().toString();
                if (u.startsWith("http://127.0.0.1") || u.startsWith(ASSET_ORIGIN)) {
                    return false;
                }
                if (u.startsWith("https://") || u.startsWith("http://")) {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u)));
                    return true;
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                startActivityForResult(Intent.createChooser(intent, "Select Chart Screenshot"), REQ_FILE);
                return true;
            }
        });

        new Thread(() -> {
            boolean alive = false;
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(LOCAL_SERVER_URL + "api/health").openConnection();
                conn.setConnectTimeout(450);
                conn.setReadTimeout(450);
                alive = (conn.getResponseCode() == 200);
                conn.disconnect();
            } catch (Exception ignored) {}
            final String target = alive ? LOCAL_SERVER_URL : ASSET_ORIGIN + "index.html";
            new Handler(Looper.getMainLooper()).post(() -> webView.loadUrl(target));
        }).start();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE && filePathCallback != null) {
            Uri[] results = (resultCode == RESULT_OK && data != null && data.getData() != null)
                ? new Uri[]{data.getData()}
                : null;
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    private static class DeltaBridge {
        @JavascriptInterface
        public String deltaCall(String urlStr, String method, String apiKey, String signature, String timestamp, String bodyStr) {
            try {
                if (urlStr == null || (!urlStr.startsWith("https://api.india.delta.exchange/")
                        && !urlStr.startsWith("https://api.delta.exchange/")
                        && !urlStr.startsWith("https://testnet-api.delta.exchange/"))) {
                    return new JSONObject().put("status", 403).put("body", "{\"error\":{\"code\":\"blocked_host\"}}").toString();
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(9000);
                conn.setReadTimeout(9000);
                conn.setRequestProperty("Accept", "application/json");
                conn.setRequestProperty("User-Agent", "TradeNova-Android/1.1.11");
                if (apiKey != null && !apiKey.isEmpty()) {
                    conn.setRequestProperty("api-key", apiKey);
                    conn.setRequestProperty("signature", signature);
                    conn.setRequestProperty("timestamp", timestamp);
                }
                if (bodyStr != null && !bodyStr.isEmpty() && ("POST".equals(method) || "PUT".equals(method))) {
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bodyStr.getBytes(StandardCharsets.UTF_8));
                    }
                }
                int code = conn.getResponseCode();
                InputStream stream = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                StringBuilder sb = new StringBuilder();
                if (stream != null) {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                    }
                }
                conn.disconnect();
                return new JSONObject().put("status", code).put("body", sb.toString()).toString();
            } catch (Exception e) {
                try {
                    String errMsg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                    return new JSONObject().put("status", 502).put("body", "{\"error\":{\"message\":\"Network/Delta connection issue: " + errMsg.replace("\"", "'") + "\"}}").toString();
                } catch (Exception ignored) {
                    return "{\"status\":502,\"body\":\"{\\\"error\\\":{\\\"message\\\":\\\"Network error\\\"}}\"}";
                }
            }
        }

        @JavascriptInterface
        public String aiPost(String urlStr, String headersJson, String bodyStr) {
            try {
                if (urlStr == null || (!urlStr.startsWith("https://generativelanguage.googleapis.com/")
                        && !urlStr.startsWith("https://api.openai.com/")
                        && !urlStr.startsWith("https://api.anthropic.com/"))) {
                    return new JSONObject().put("status", 403).put("body", "{\"error\":{\"message\":\"blocked_ai_host\"}}").toString();
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(25000);
                conn.setReadTimeout(45000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("Accept", "application/json");
                if (headersJson != null && !headersJson.isEmpty()) {
                    JSONObject hj = new JSONObject(headersJson);
                    Iterator<String> keys = hj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, hj.optString(k, ""));
                    }
                }
                conn.setDoOutput(true);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write((bodyStr == null ? "{}" : bodyStr).getBytes(StandardCharsets.UTF_8));
                }
                int code = conn.getResponseCode();
                InputStream stream = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                StringBuilder sb = new StringBuilder();
                if (stream != null) {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) sb.append(line);
                    }
                }
                conn.disconnect();
                return new JSONObject().put("status", code).put("body", sb.toString()).toString();
            } catch (Exception e) {
                try {
                    String errMsg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                    return new JSONObject().put("status", 502).put("body", "{\"error\":{\"message\":\"AI network issue: " + errMsg.replace("\"", "'") + "\"}}").toString();
                } catch (Exception ignored) {
                    return "{\"status\":502,\"body\":\"{\\\"error\\\":{\\\"message\\\":\\\"AI network error\\\"}}\"}";
                }
            }
        }
    }
}
