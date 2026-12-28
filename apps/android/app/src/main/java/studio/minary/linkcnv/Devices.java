package studio.minary.linkcnv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

/**
 * Finding LinkCnv controllers on the network and asking one who it is. Except for bind() everything here blocks: call it
 * off the UI thread.
 *
 * Factory Wi-Fi often has no internet. Android then sends everything over mobile data, where no conveyor can be reached,
 * so every connection here names the Wi-Fi / Ethernet network it wants.
 */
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
    static String ask(Network via, String base, int timeoutMs) throws IOException {
        URL u = new URL(base + "/api/status");
        HttpURLConnection c = (HttpURLConnection) (via == null ? u.openConnection() : via.openConnection(u));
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

    /**
     * Asks every address of the local network. `found` gets (name, base) from worker threads. -> false without a network
     *
     * The first round is quick. If nobody answered, the second one waits long enough for a lost first packet to be
     * sent again (1 s), which happens on busy Wi-Fi; it stays within the 254 addresses next to this device.
     */
    static boolean scan(Context ctx, BiConsumer<String, String> found) {
        Set<String> seen = ConcurrentHashMap.newKeySet();
        return round(ctx, found, seen, 22, 700) && (!seen.isEmpty() || round(ctx, found, seen, 24, 2500));
    }

    private static boolean round(Context ctx, BiConsumer<String, String> found, Set<String> seen, int widest, int timeoutMs) {
        ExecutorService pool = Executors.newFixedThreadPool(64);
        boolean any = false;
        ConnectivityManager cm = ctx.getSystemService(ConnectivityManager.class);
        for (Network n : local(cm)) {
            for (LinkAddress la : addresses(cm, n)) {
                any = true;
                int ip = toInt(la.getAddress()), mask = mask(Math.max(widest, la.getPrefixLength()));
                for (int a = (ip & mask) + 1; a < (ip | ~mask); a++) {
                    if (a == ip) continue;
                    String base = "http://" + (a >>> 24) + "." + (a >> 16 & 255) + "." + (a >> 8 & 255) + "." + (a & 255) + ":" + PORT;
                    pool.execute(() -> {
                        try {
                            String name = ask(n, base, timeoutMs);
                            if (name != null && seen.add(base)) found.accept(name, base);
                        } catch (IOException ignored) {
                            // nobody there
                        }
                    });
                }
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(20, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        pool.shutdownNow();
        return any;
    }

    /** The Wi-Fi / Ethernet network `base` is on; null = let Android decide (reached by VPN, a router, the internet). */
    static Network networkOf(Context ctx, String base) {
        String host = Uri.parse(base).getHost();
        ConnectivityManager cm = ctx.getSystemService(ConnectivityManager.class);
        for (Network n : local(cm)) {
            if (host == null) break;
            if (!host.matches("\\d+(\\.\\d+){3}")) {
                if (host.endsWith(".local")) return n;
                continue;
            }
            int ip = 0;
            for (String part : host.split("\\.")) ip = ip << 8 | Integer.parseInt(part) & 255;
            for (LinkAddress la : addresses(cm, n)) {
                int mask = mask(la.getPrefixLength());
                if ((toInt(la.getAddress()) & mask) == (ip & mask)) return n;
            }
        }
        return null;
    }

    /** Everything this app does from now on, its web page included, uses the network of `base`. */
    static void bind(Context ctx, String base) {
        ctx.getSystemService(ConnectivityManager.class).bindProcessToNetwork(base == null ? null : networkOf(ctx, base));
    }

    @SuppressWarnings("deprecation")
    private static List<Network> local(ConnectivityManager cm) {
        List<Network> out = new ArrayList<>();
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities cap = cm.getNetworkCapabilities(n);
            if (cap != null && !cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                    && (cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || cap.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) out.add(n);
        }
        return out;
    }

    private static List<LinkAddress> addresses(ConnectivityManager cm, Network n) {
        List<LinkAddress> out = new ArrayList<>();
        LinkProperties lp = cm.getLinkProperties(n);
        if (lp != null) for (LinkAddress la : lp.getLinkAddresses()) if (la.getAddress() instanceof Inet4Address) out.add(la);
        return out;
    }

    private static int mask(int prefix) {
        return prefix <= 0 ? 0 : -1 << (32 - Math.min(prefix, 30));
    }

    private static int toInt(InetAddress a) {
        byte[] b = a.getAddress();
        return (b[0] & 255) << 24 | (b[1] & 255) << 16 | (b[2] & 255) << 8 | (b[3] & 255);
    }
}
