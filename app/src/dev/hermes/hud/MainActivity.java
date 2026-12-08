package dev.hermes.hud;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;

/**
 * Fullscreen kiosk shell for the Hermes HUD.
 * Tries the host over Tailscale first, then falls back to the USB/adb tunnel,
 * and re-probes when the current endpoint goes away.
 */
public class MainActivity extends Activity {
    private static final String[] URLS = {
        "http://100.77.188.3:8080/office/", // this machine over Tailscale
        "http://192.168.68.50:8080/office/", // this machine on the same Wi-Fi
        "http://127.0.0.1:8080/office/",    // fallback: adb reverse over USB
    };

    private WebView web;
    private String currentUrl;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private final Runnable retry = new Runnable() {
        @Override
        public void run() {
            loadNext();
        }
    };

    private final Runnable healthCheck = new Runnable() {
        @Override
        public void run() {
            final String cur = currentUrl;
            new Thread(new Runnable() {
                @Override
                public void run() {
                    boolean ok = cur != null && canConnect(cur);
                    if (!ok) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                loadNext();
                            }
                        });
                    }
                    handler.postDelayed(healthCheck, 10000);
                }
            }).start();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUi();

        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(0xFF070A10);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    handler.removeCallbacks(retry);
                    handler.postDelayed(retry, 2500);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                hideSystemUi();
            }
        });

        setContentView(web);
        loadNext();
        handler.postDelayed(healthCheck, 10000);
    }

    /** Loads the first URL that actually accepts a connection (Tailscale, then USB). */
    private void loadNext() {
        if (web == null) return;
        new Thread(new Runnable() {
            @Override
            public void run() {
                final int idx = reachableIndex();
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (web == null) return;
                        if (idx >= 0) {
                            currentUrl = URLS[idx];
                            web.loadUrl(currentUrl);
                        } else {
                            handler.removeCallbacks(retry);
                            handler.postDelayed(retry, 2500);
                        }
                    }
                });
            }
        }).start();
    }

    private int reachableIndex() {
        for (int i = 0; i < URLS.length; i++) {
            if (canConnect(URLS[i])) return i;
        }
        return -1;
    }

    private boolean canConnect(String url) {
        try {
            URI u = URI.create(url);
            int port = u.getPort() > 0 ? u.getPort() : 80;
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(u.getHost(), port), 700);
                return true;
            }
        } catch (Exception e) {
            return false;
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        if (web != null) web.resumeTimers();
    }

    @Override
    protected void onPause() {
        if (web != null) web.pauseTimers();
        super.onPause();
    }

    @Override
    public void onBackPressed() {
        // kiosk: swallow Back so the HUD stays on screen
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
