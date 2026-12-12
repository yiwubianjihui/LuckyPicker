package com.luckypicker.app;

import android.content.ContentValues;
import android.net.Uri;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 供网页 JS 调用的原生桥（window.LuckyBridge），契约见 web/app.js 的 Host.*：
 *   LuckyBridge.isBootEnabled()               -> "1"/"0"
 *   LuckyBridge.setBootEnabled(b)             -> 持久化开机自启动开关
 *   LuckyBridge.saveFile(name, b64, mime)     -> 写出到「下载」目录，返回是否受理
 *   LuckyBridge.openExternal(url)             -> http/https 交外部浏览器
 * 说明：独立静态类，避免内部类在 d8 打包时触发兼容问题。
 * @JavascriptInterface 方法跑在 JavaBridge 线程，不是 UI 线程 —— 一切 UI/Activity 操作
 * 必须 web.post(...) / runOnUiThread(...) 转回去，否则会抛 "Can't create handler inside thread..."。
 */
public class Bridge {
    /** 运行时存储权限请求码（仅 API 24~28 路径用到） */
    private static final int REQ_STORAGE = 0x4C02;

    private final MainActivity activity;
    private final WebView web;

    public Bridge(MainActivity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    @JavascriptInterface
    public String isBootEnabled() {
        SharedPreferences sp = activity.getSharedPreferences(MainActivity.PREFS, activity.MODE_PRIVATE);
        return sp.getBoolean(MainActivity.KEY_BOOT, false) ? "1" : "0";
    }

    @JavascriptInterface
    public void setBootEnabled(final boolean enabled) {
        SharedPreferences sp = activity.getSharedPreferences(MainActivity.PREFS, activity.MODE_PRIVATE);
        sp.edit().putBoolean(MainActivity.KEY_BOOT, enabled).apply();
        web.post(() -> Toast.makeText(activity,
                enabled ? "已开启开机自启动" : "已关闭开机自启动",
                Toast.LENGTH_SHORT).show());
    }

    /**
     * 导出名单/记录到「下载」。base64 是网页侧 Host.toBase64 产出的标准 base64（可含换行）。
     * API 29+ 用 MediaStore.Downloads（分区存储，不需要存储权限）；
     * 24~28 走公共目录直写，需要 WRITE_EXTERNAL_STORAGE（manifest 里 maxSdkVersion=28）。
     * 返回值只表示「已开始/已受理」，真实结果以 Toast 呈现——跨线程同步等结果会有 ANR 风险。
     */
    @JavascriptInterface
    public boolean saveFile(final String name, final String base64, final String mime) {
        final byte[] data;
        try {
            data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            toast("导出失败：文件内容解码错误");
            return false;
        }
        if (data == null || data.length == 0) {
            toast("导出失败：内容为空");
            return false;
        }
        final String fileName = safeName(name);
        final String mimeType = (mime == null || mime.trim().isEmpty())
                ? "application/octet-stream" : mime.trim();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveViaMediaStore(fileName, mimeType, data);
            } else {
                saveViaPublicDir(fileName, data);
            }
            return true;
        } catch (Exception e) {
            toast("导出失败：" + e.getMessage());
            return false;
        }
    }

    /** API 29+：RELATIVE_PATH 让文件出现在系统「下载」App 里 */
    private void saveViaMediaStore(String fileName, String mimeType, byte[] data) throws Exception {
        ContentValues cv = new ContentValues();
        cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        cv.put(MediaStore.Downloads.MIME_TYPE, mimeType);
        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri uri = activity.getContentResolver()
                .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
        if (uri == null) throw new Exception("系统未创建下载项");
        OutputStream os = activity.getContentResolver().openOutputStream(uri);
        if (os == null) throw new Exception("无法写入下载项");
        try {
            os.write(data);
            os.flush();
        } finally {
            try { os.close(); } catch (Exception ignore) {}
        }
        toast("已保存到「下载」：" + fileName);
    }

    /** API 24~28：公共下载目录 + 运行时存储权限（缺权限时只申请并提示，用户重做一次即可） */
    private void saveViaPublicDir(String fileName, byte[] data) throws Exception {
        if (activity.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE},
                    REQ_STORAGE);
            toast("需要存储权限，允许后请再点一次导出");
            return;
        }
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建下载目录");
        File target = new File(dir, fileName);
        OutputStream os = new FileOutputStream(target);
        try {
            os.write(data);
            os.flush();
        } finally {
            try { os.close(); } catch (Exception ignore) {}
        }
        toast("已保存到 " + target.getAbsolutePath());
    }

    @JavascriptInterface
    public boolean openExternal(final String url) {
        if (!MainActivity.isHttpUrl(url)) {
            toast("只支持打开 http/https 链接");
            return false;
        }
        activity.runOnUiThread(() -> activity.openExternal(url));
        return true;
    }

    private void toast(final String msg) {
        web.post(() -> Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show());
    }

    /** 只保留文件名部分并剔掉路径分隔符，防止 ../ 之类写到目录外 */
    private static String safeName(String raw) {
        String n = raw == null ? "" : raw.trim();
        n = n.replace('\\', '/');
        int slash = n.lastIndexOf('/');
        if (slash >= 0) n = n.substring(slash + 1);
        n = n.replaceAll("[\\p{Cntrl}:*?\"<>|]", "_");
        if (n.isEmpty()) n = "luckypicker-export.txt";
        return n.length() > 120 ? n.substring(n.length() - 120) : n;
    }
}
