package studio.minary.linkcnv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The LinkCnv screen for phones and tablets. The controller itself runs on a Raspberry Pi or a PC; this app finds it on
 * the network and shows its screen. Nothing here moves a motor: a held button in manual mode is repeated by the page, and
 * the controller stops by itself 0.7 s after the page goes silent (app in the background, Wi-Fi lost, screen off).
 */
public final class MainActivity extends Activity {
    private static final int PICK_FILE = 1, SAVE_FILE = 2;
    private static final int MIN_WEBVIEW = 111;             // the UI's CSS needs this

    private FrameLayout root;
    private View connect;
    private TextView status;
    private LinearLayout devices;
    private EditText address;
    private WebView web;
    private SharedPreferences prefs;
    private String base;                    // the controller being shown
    private volatile int attempt;                    // a newer attempt (or the connect screen) cancels older ones
    private ValueCallback<Uri[]> picked;
    private String toSave;
    private ConnectivityManager.NetworkCallback onWifi;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("device", MODE_PRIVATE);
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.bg));
        root.setOnApplyWindowInsetsListener((v, in) -> {     // keep clear of system bars, camera hole and keyboard
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        connect = getLayoutInflater().inflate(R.layout.connect, root, false);
        root.addView(connect);
        status = connect.findViewById(R.id.status);
        devices = connect.findViewById(R.id.devices);
        address = connect.findViewById(R.id.address);
        int wide = (int) (560 * getResources().getDisplayMetrics().density);
        View column = connect.findViewById(R.id.column);
        connect.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            int side = Math.max((int) (24 * getResources().getDisplayMetrics().density), (r - l - wide) / 2);
            if (column.getPaddingLeft() != side) column.post(() -> column.setPadding(side, column.getPaddingTop(), side, column.getPaddingBottom()));
        });
        connect.findViewById(R.id.find).setOnClickListener(v -> find());
        connect.findViewById(R.id.connect).setOnClickListener(v -> openTyped());
        address.setOnEditorActionListener((v, id, ev) -> { openTyped(); return true; });

        String last = prefs.getString("base", null);
        if (last != null) {
            address.setText(last.replace("http://", "").replace(":" + Devices.PORT, ""));
            open(last);
        }
        // Wi-Fi came (back): use the new connection for the page that is open
        onWifi = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onLinkPropertiesChanged(Network n, LinkProperties lp) {
                runOnUiThread(() -> { if (web != null) Devices.bind(MainActivity.this, base); });
            }
        };
        getSystemService(ConnectivityManager.class).registerNetworkCallback(new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
                .build(), onWifi);

        PackageInfo wv = WebView.getCurrentWebViewPackage();
        try {
            if (wv != null && Integer.parseInt(wv.versionName.split("\\.")[0]) < MIN_WEBVIEW) {
                new AlertDialog.Builder(this).setMessage(R.string.old_webview).setPositiveButton(android.R.string.ok, null).show();
            }
        } catch (NumberFormatException ignored) {
            // unusual version text: assume it is fine
        }
    }

    // ---- choosing a controller -------------------------------------------------------------
    private void find() {
        int mine = ++attempt;
        devices.removeAllViews();
        status.setText(R.string.finding);
        View button = connect.findViewById(R.id.find);
        button.setEnabled(false);
        new Thread(() -> {
            boolean network = Devices.scan(this, (name, url) -> runOnUiThread(() -> { if (mine == attempt) addDevice(name, url); }));
            runOnUiThread(() -> {
                button.setEnabled(true);
                if (mine == attempt) status.setText(!network ? R.string.no_network : devices.getChildCount() == 0 ? R.string.none : R.string.found);
            });
        }).start();
    }

    private void addDevice(String name, String url) {
        float dp = getResources().getDisplayMetrics().density;
        Button b = new Button(this);
        b.setText(getString(R.string.app).equals(name) ? url : name + "\n" + url.replace("http://", ""));
        b.setAllCaps(false);
        b.setTextColor(getColor(R.color.text));
        b.setTextSize(17);
        b.setBackgroundResource(R.drawable.button_card);
        b.setStateListAnimator(null);
        b.setPadding((int) (18 * dp), (int) (12 * dp), (int) (18 * dp), (int) (12 * dp));
        b.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        b.setOnClickListener(v -> open(url));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) (10 * dp);
        devices.addView(b, lp);
    }

    private void openTyped() {
        String url = Devices.normalize(address.getText().toString());
        if (url == null) { status.setText(R.string.bad_address); return; }
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
        open(url);
    }

    /** Waits until the controller answers (a panel may be switched on before the controller is up), then shows its screen. */
    private void open(String url) {
        int mine = ++attempt;
        String shown = url.replace("http://", "");
        status.setText(getString(R.string.connecting, shown));
        new Thread(() -> {
            while (mine == attempt && !isDestroyed()) {
                try {
                    String name = Devices.ask(Devices.networkOf(this, url), url, 4000);
                    runOnUiThread(() -> {
                        if (mine != attempt) return;
                        if (name == null) status.setText(getString(R.string.not_ours, shown)); else show(url);
                    });
                    return;
                } catch (IOException e) {
                    runOnUiThread(() -> { if (mine == attempt) status.setText(getString(R.string.waiting, shown)); });
                }
                try { Thread.sleep(2000); } catch (InterruptedException e) { return; }
            }
        }).start();
    }

    private void chooseDevice() {
        attempt++;
        closeWeb();
        base = null;
        Devices.bind(this, null);
        prefs.edit().remove("base").apply();
        devices.removeAllViews();
        status.setText(R.string.help);
        connect.setVisibility(View.VISIBLE);
    }

    // ---- the controller's screen -----------------------------------------------------------
    @SuppressLint("SetJavaScriptEnabled")
    private void show(String url) {
        closeWeb();
        base = url;
        prefs.edit().putString("base", url).apply();
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setKeepScreenOn(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);                                  // the page has its own text size setting
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "LinkCnvApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Files());
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        connect.setVisibility(View.GONE);
        Devices.bind(this, url);
        web.loadUrl(url + "/");
    }

    private void closeWeb() {
        if (web == null) return;
        root.removeView(web);
        web.destroy();
        web = null;
    }

    private void lost() {                                    // back to waiting for the same controller
        String url = base;
        closeWeb();
        connect.setVisibility(View.VISIBLE);
        if (url != null) open(url);
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (base != null && u.toString().startsWith(base + "/")) return false;
            String host = u.getHost() == null ? "" : u.getHost();
            if ("http".equals(u.getScheme()) && (host.endsWith(".local") || host.matches("(10|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\..*"))) {
                String url = Devices.normalize("http://" + u.getAuthority());      // another conveyor of the line
                if (url != null) { connect.setVisibility(View.VISIBLE); closeWeb(); open(url); }
                return true;
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, u));
            } catch (ActivityNotFoundException ignored) {
                // no browser on this device
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame() && v == web) v.post(MainActivity.this::lost);
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            if (v == web) lost();
            return true;
        }
    }

    // ---- files, printing (a WebView does neither by itself) ----------------------------------
    private final class Files extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picked != null) picked.onReceiveValue(null);
            picked = cb;
            try {
                startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK_FILE);
            } catch (ActivityNotFoundException e) {
                picked = null;
                return false;
            }
            return true;
        }
    }

    /** window.LinkCnvApp in the page (ui/src/native.ts). Called on a background thread. */
    private final class Bridge {
        @JavascriptInterface
        public void saveFile(String name, String text) {
            runOnUiThread(() -> {
                toSave = text;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/json").putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    toast(R.string.save_failed);
                }
            });
        }

        @JavascriptInterface
        public void print() {
            runOnUiThread(() -> {
                if (web != null) getSystemService(PrintManager.class).print("LinkCnv", web.createPrintDocumentAdapter("LinkCnv"), new PrintAttributes.Builder().build());
            });
        }

        @JavascriptInterface
        public void chooseDevice() {
            runOnUiThread(MainActivity.this::chooseDevice);
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == PICK_FILE && picked != null) {
            picked.onReceiveValue(uri == null ? null : new Uri[]{uri});
            picked = null;
        } else if (request == SAVE_FILE) {
            if (uri != null && toSave != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    out.write(toSave.getBytes(StandardCharsets.UTF_8));
                    toast(R.string.saved);
                } catch (IOException | NullPointerException e) {
                    toast(R.string.save_failed);
                }
            }
            toSave = null;
        }
    }

    private void toast(int text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    // ---- life cycle ------------------------------------------------------------------------
    @Override
    protected void onPause() {
        if (web != null) web.onPause();                      // the page goes silent: anything held stops
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        attempt++;
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(onWifi);
        closeWeb();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        if (web.canGoBack()) { web.goBack(); return; }
        new AlertDialog.Builder(this)
                .setItems(new CharSequence[]{getString(R.string.other), getString(R.string.quit)}, (d, i) -> { if (i == 0) chooseDevice(); else finishAndRemoveTask(); })
                .setNegativeButton(R.string.cancel, null).show();
    }
}
