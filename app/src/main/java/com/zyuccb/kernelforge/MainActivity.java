package com.zyuccb.kernelforge;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * Single-Activity host. The UI is a local WebView page (assets/www/), all
 * privileged work goes through {@link KFBridge}. No remote content is ever
 * loaded; network downloads happen only in native code.
 */
public class MainActivity extends Activity {

    private static final String TAG = "KernelForge";
    public static final String EXTRA_PREVIEW = "kf_preview";
    private static final int REQ_POST_NOTIFICATIONS = 1001;
    private static final int BG = Color.parseColor("#0E0F11");

    private WebView webView;
    private KFBridge bridge;
    private boolean previewMode;
    private String previewName = "";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Preview mode: debug builds only, and only when launched explicitly
        // with an extra. Release builds ignore the extra completely.
        String extra = getIntent() != null ? getIntent().getStringExtra(EXTRA_PREVIEW) : null;
        if (BuildConfig.DEBUG && extra != null && !extra.trim().isEmpty()) {
            previewName = extra.trim();
        }
        previewMode = BuildConfig.DEBUG && !previewName.isEmpty();

        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            w.setNavigationBarContrastEnforced(false);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        webView.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView);
        setContentView(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setBlockNetworkLoads(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            s.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            s.setAlgorithmicDarkeningAllowed(false);
        }
        webView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        bridge = new KFBridge(this, previewMode, previewName);
        webView.addJavascriptInterface(bridge, "KF");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Never navigate away from the local app assets. External links
                // must go through KF.openUrl() (system browser).
                String url = request != null && request.getUrl() != null ? request.getUrl().toString() : "";
                Log.w(TAG, "blocked webview navigation: " + url);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "page finished: " + url);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d(TAG, "JS: " + cm.message() + " (line " + cm.lineNumber() + ")");
                return true;
            }
        });

        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){if(window.__kfOnResume){try{window.__kfOnResume();}catch(e){}}})();", null);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        // Let the UI close an open modal / go up one screen first. Only finish
        // the Activity when the page says it did not handle the back press.
        webView.evaluateJavascript(
                "(function(){try{return !!(window.__kfHandleBack && window.__kfHandleBack());}catch(e){return false;}})();",
                value -> {
                    if (!"true".equals(value)) {
                        finish();
                    }
                });
    }

    public void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_POST_NOTIFICATIONS);
                }
            } catch (Exception e) {
                Log.w(TAG, "requestNotificationPermission failed", e);
            }
        }
    }

    @Override
    protected void onDestroy() {
        // If no root command or download is still running, the keep-alive
        // service has nothing to protect; tear it down with the UI. Active work
        // keeps the service (and thus the process) alive.
        try {
            if (!KFShell.getInstance().hasRunning() && !KFDownloader.getInstance().hasRunning()) {
                KeepAliveService.stop(this);
            }
        } catch (Exception ignored) {
        }
        if (webView != null) {
            try {
                webView.removeJavascriptInterface("KF");
            } catch (Exception ignored) {
            }
            try {
                webView.loadUrl("about:blank");
                webView.destroy();
            } catch (Exception ignored) {
            }
            webView = null;
        }
        super.onDestroy();
    }
}
