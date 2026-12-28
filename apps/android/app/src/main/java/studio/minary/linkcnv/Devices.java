package studio.minary.linkcnv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.URL;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

/** Finding LinkCnv controllers on the network and asking one who it is. Everything here blocks: call it off the UI thread. */
final class Devices {
    static final int PORT = 8080;

    private Devices() {}

    /** "192.168.0.10", "pi.local:8081", "http://..." -> "http://host:port", or null when it cannot be an address. */
    static String normalize(String typed) {
        String s = typed.trim();
        if (s.isEmpty() || s.contains(" ")) return null;
        try {
            URL u = new URL(s.contains("://") ? s : "http://" + s);
            if (u.getHost().isEmpty() || !(u.getProtocol().equals("http") || u.getProtocol().equals("https"))) return null;
            int port = u.getPort() > 0 ? u.getPort() : u.getProtocol().equals("https") ? 443 : PORT;
            return u.getProtocol() + "://" + u.getHost() + ":" + port;
        } catch (IOException e) {
            return null;
        }
    }

    /** Name of the conveyor at `base`; null when something else answers there. IOException: nobody answers. */
    static String ask(String base, int timeoutMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(base + "/api/status").openConnection();
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(Math.max(timeoutMs, 2000));
        c.setInstanceFollowRedirects(false);
        try {
            if (c.getResponseCode() != 200) return null;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0 && buf.size() < 2_000_000; ) buf.write(b, 0, n);
            }
            JSONObject o = new JSONObject(buf.toString("UTF-8"));
            if (!o.has("loop_age_ms")) return null;
            JSONObject m = o.getJSONObject("module");
            return m.optString("name", m.optString("id", "LinkCnv"));
        } catch (org.json.JSONException e) {
            return null;
        } finally {
            c.disconnect();
        }
    }

    /** Asks every address of the local network. `found` gets (name, base) from worker threads. -> false without a network */
    static boolean scan(Context ctx, BiConsumer<String, String> found) {
        Set<String> hosts = hosts(ctx);
        if (hosts.isEmpty()) return false;
        ExecutorService pool = Executors.newFixedThreadPool(64);
        for (String h : hosts) {
            pool.execute(() -> {
                String base = "http://" + h + ":" + PORT;
                try {
                    String name = ask(base, 700);
                    if (name != null) found.accept(name, base);
                } catch (IOException ignored) {
                    // nobody there
                }
            });
        }
        pool.shutdown();
        try {
            pool.awaitTermination(15, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        pool.shutdownNow();
        return true;
    }

    private static Set<String> hosts(Context ctx) {
        Set<String> out = new LinkedHashSet<>();
        ConnectivityManager cm = ctx.getSystemService(ConnectivityManager.class);
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities cap = cm.getNetworkCapabilities(n);
            LinkProperties lp = cm.getLinkProperties(n);
            if (cap == null || lp == null || cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            // mobile data is not a local network
            if (!cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !cap.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) continue;
            for (LinkAddress la : lp.getLinkAddresses()) {
                if (!(la.getAddress() instanceof Inet4Address)) continue;
                byte[] b = la.getAddress().getAddress();
                int ip = (b[0] & 255) << 24 | (b[1] & 255) << 16 | (b[2] & 255) << 8 | (b[3] & 255);
                int bits = Math.min(30, Math.max(22, la.getPrefixLength()));        // at most 1022 addresses
                int mask = -1 << (32 - bits);
                for (int a = (ip & mask) + 1; a < (ip | ~mask); a++) {
                    if (a != ip) out.add((a >>> 24) + "." + (a >> 16 & 255) + "." + (a >> 8 & 255) + "." + (a & 255));
                }
            }
        }
        return out;
    }
}
