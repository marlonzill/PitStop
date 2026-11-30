package br.com.pitstopsports.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String UPDATES_SUBDIR = "updates";
    private static final String APK_FILENAME = "PitStop-Sports-update.apk";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";

    private volatile File pendingApkFile;

    @Override
    public void load() {
        super.load();
        cleanupCachedApks();
    }

    private File getUpdatesDir() {
        return new File(getContext().getCacheDir(), UPDATES_SUBDIR);
    }

    private void cleanupCachedApks() {
        try {
            File dir = getUpdatesDir();
            if (!dir.exists() || !dir.isDirectory()) return;
            File[] files = dir.listFiles();
            if (files == null) return;
            for (File f : files) {
                if (f.isFile() && f.getName().toLowerCase().endsWith(".apk")) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (Exception ignored) {
            // Ignore cleanup issues
        }
    }

    @PluginMethod
    public void getInstalledAppVersion(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            PackageInfo info = pm.getPackageInfo(context.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject res = new JSObject();
            res.put("versionCode", versionCode);
            res.put("versionName", info.versionName != null ? info.versionName : "");
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível obter a versão instalada.", e);
        }
    }

    @PluginMethod
    public void fetchUrlNoCache(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL não informada.");
            return;
        }
        final String targetUrl = rawUrl.trim();
        if (!targetUrl.startsWith("https://") && !targetUrl.startsWith("http://")) {
            call.reject("URL inválida.");
            return;
        }
        final String acceptHeader = call.getString("accept", "application/json,application/vnd.github+json,*/*");

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = targetUrl;
                int redirects = 0;
                int statusCode = 0;
                while (redirects < 8) {
                    URL urlObj = new URL(currentUrl);
                    conn = (HttpURLConnection) urlObj.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(12000);
                    conn.setReadTimeout(15000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setUseCaches(false);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    conn.setRequestProperty("Pragma", "no-cache");
                    conn.setRequestProperty("Accept", acceptHeader);
                    conn.setRequestProperty("User-Agent", "PitStop-Sports-Updater");
                    conn.connect();

                    statusCode = conn.getResponseCode();
                    if (statusCode == HttpURLConnection.HTTP_MOVED_PERM
                        || statusCode == HttpURLConnection.HTTP_MOVED_TEMP
                        || statusCode == HttpURLConnection.HTTP_SEE_OTHER
                        || statusCode == 307
                        || statusCode == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.trim().isEmpty()) {
                            call.reject("Redirecionamento inválido ao consultar manifesto.");
                            return;
                        }
                        URL nextUrl = new URL(urlObj, location);
                        currentUrl = nextUrl.toString();
                        redirects++;
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("Muitos redirecionamentos ao consultar URL.");
                    return;
                }

                InputStream stream = (statusCode >= 200 && statusCode < 300)
                    ? conn.getInputStream()
                    : conn.getErrorStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                if (stream != null) {
                    try (InputStream in = new BufferedInputStream(stream)) {
                        byte[] buf = new byte[8192];
                        int n;
                        int total = 0;
                        while ((n = in.read(buf)) != -1) {
                            total += n;
                            if (total > 2 * 1024 * 1024) {
                                call.reject("Resposta excedeu o limite máximo.");
                                return;
                            }
                            baos.write(buf, 0, n);
                        }
                    }
                }

                String body = baos.toString(StandardCharsets.UTF_8.name());
                if (statusCode < 200 || statusCode >= 300) {
                    call.reject("HTTP " + statusCode + (body.isEmpty() ? "" : ": " + body.substring(0, Math.min(200, body.length()))));
                    return;
                }

                JSObject res = new JSObject();
                res.put("status", statusCode);
                res.put("body", body);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Erro ao consultar URL: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL do APK não informada.");
            return;
        }
        final String downloadUrl = rawUrl.trim();
        if (!downloadUrl.startsWith("https://") && !downloadUrl.startsWith("http://")) {
            call.reject("URL de atualização inválida.");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                cleanupCachedApks();
                File dir = getUpdatesDir();
                if (!dir.exists() && !dir.mkdirs()) {
                    call.reject("Não foi possível preparar diretório temporário de atualização.");
                    return;
                }
                File outFile = new File(dir, APK_FILENAME);
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }

                String currentUrl = downloadUrl;
                int redirects = 0;
                while (redirects < 8) {
                    URL urlObj = new URL(currentUrl);
                    conn = (HttpURLConnection) urlObj.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setUseCaches(false);
                    conn.setRequestProperty("Cache-Control", "no-cache");
                    conn.setRequestProperty("Pragma", "no-cache");
                    conn.setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*");
                    conn.setRequestProperty("User-Agent", "PitStop-Sports-Updater");
                    conn.connect();

                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.trim().isEmpty()) {
                            call.reject("Redirecionamento inválido ao baixar o APK.");
                            return;
                        }
                        URL nextUrl = new URL(urlObj, location);
                        currentUrl = nextUrl.toString();
                        redirects++;
                        continue;
                    }

                    if (code < 200 || code >= 300) {
                        conn.disconnect();
                        call.reject("Servidor respondeu HTTP " + code + " ao baixar o APK.");
                        return;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("Muitos redirecionamentos ao baixar o APK.");
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0;
                long lastEmitMs = 0;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloaded += read;
                        long now = System.currentTimeMillis();
                        if (now - lastEmitMs >= 120) {
                            lastEmitMs = now;
                            emitProgress(downloaded, totalBytes);
                        }
                    }
                    out.flush();
                }

                emitProgress(downloaded, totalBytes > 0 ? totalBytes : downloaded);

                if (!outFile.exists() || outFile.length() < 100_000L) {
                    call.reject("Arquivo APK baixado está incompleto ou inválido.");
                    return;
                }

                pendingApkFile = outFile;

                if (getActivity() == null) {
                    call.reject("Atividade Android indisponível para instalar.");
                    return;
                }

                getActivity().runOnUiThread(() -> proceedToApkInstaller(outFile, call));
            } catch (Exception e) {
                call.reject("Falha ao baixar o APK de atualização: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    private void emitProgress(long bytesRead, long totalBytes) {
        int pct = totalBytes > 0
            ? (int) Math.min(100, Math.max(0, Math.round((bytesRead * 100.0) / totalBytes)))
            : -1;
        JSObject payload = new JSObject();
        payload.put("progress", pct);
        payload.put("bytesRead", bytesRead);
        payload.put("totalBytes", totalBytes);
        notifyListeners("apkDownloadProgress", payload);
    }

    private void proceedToApkInstaller(File apkFile, PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !context.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.getPackageName())
            );
            startActivityForResult(call, permIntent, "onUnknownSourcesPermissionResult");
            return;
        }
        launchApkInstallerIntent(apkFile, call);
    }

    @ActivityCallback
    private void onUnknownSourcesPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !context.getPackageManager().canRequestPackageInstalls()) {
            JSObject res = new JSObject();
            res.put("launched", false);
            res.put("needsPermission", true);
            call.resolve(res);
            return;
        }

        File apk = pendingApkFile;
        if (apk == null || !apk.exists()) {
            apk = new File(getUpdatesDir(), APK_FILENAME);
        }
        if (!apk.exists()) {
            call.reject("Arquivo APK não encontrado após conceder permissão.");
            return;
        }
        launchApkInstallerIntent(apk, call);
    }

    private void launchApkInstallerIntent(File apkFile, PluginCall call) {
        try {
            Context context = getContext();
            Uri apkUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, APK_MIME_TYPE);
            installIntent.addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
            );
            context.startActivity(installIntent);

            JSObject res = new JSObject();
            res.put("launched", true);
            res.put("needsPermission", false);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível abrir o instalador do Android: " + e.getMessage(), e);
        }
    }
}
