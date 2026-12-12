package com.luckypicker.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebSettings;
import android.webkit.WebView;

/**
 * WebView 壳：名单、记录、统计都存在 WebView 自己的 localStorage 里，原生侧只提供三件事
 *   1) 文件选择：网页 &lt;input type=file&gt; → 系统选择器（FileChooserClient）
 *   2) 链接路由：包内 asset 留在 WebView，http/https 交外部浏览器（ShellClient）
 *   3) 返回键：先问 JS（LuckyPicker.onBack 关弹层），没有弹层可关才退出
 * 加上 LuckyBridge 的导出保存与开机自启动。契约以 web/app.js 的 Host.* 为准。
 */
public class MainActivity extends Activity {
    static final String PREFS = "luckypicker";
    static final String KEY_BOOT = "boot_enabled";
    /**
     * 返回键询问 JS 的脚本。JS 侧异常时按「未处理」处理并退出，
     * 不能把用户锁死在页面里（所以整段包在 try/catch 里）。
     */
    private static final String JS_ON_BACK =
            "(function(){try{return !!(window.LuckyPicker&&window.LuckyPicker.onBack&&window.LuckyPicker.onBack());}catch(e){return false;}})()";

    private WebView web;
    private FileChooserClient fileChooser;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        // 文件选择器给回来的是 content:// URI，关掉内容访问会让网页侧 FileReader 读不到字节
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        web.setWebViewClient(new ShellClient(this));
        fileChooser = new FileChooserClient(this);
        web.setWebChromeClient(fileChooser);
        // 暴露给网页 JS：开机自启动开关 + 导出保存 + 外链（LuckyBridge.*）
        web.addJavascriptInterface(new Bridge(this, web), "LuckyBridge");
        web.loadUrl("file:///android_asset/index.html");
        setContentView(web);
    }

    /** http/https 判定（scheme 大小写不敏感；其它一律不算） */
    static boolean isHttpUrl(String url) {
        if (url == null) return false;
        String low = url.toLowerCase(java.util.Locale.ROOT);
        return low.startsWith("http://") || low.startsWith("https://");
    }

    /** ShellClient（UI 线程）与 Bridge（JavaBridge 线程）共用 */
    boolean openExternal(final String url) {
        if (!isHttpUrl(url)) return false;
        if (Looper.myLooper() == Looper.getMainLooper()) return openExternalNow(url);
        runOnUiThread(() -> openExternalNow(url));
        return true;
    }

    private boolean openExternalNow(String url) {
        try {
            Intent it = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(it);
            return true;
        } catch (Exception e) {
            android.widget.Toast.makeText(this, "没有应用能打开该链接", android.widget.Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (fileChooser != null && fileChooser.handleResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        // 弹层交给 JS 关；evaluateJavascript 的回调回到调用线程（这里即 UI 线程）
        web.evaluateJavascript(JS_ON_BACK, (ValueCallback<String>) value -> {
            if (isTrue(value)) return;
            finish();
        });
    }

    /** evaluateJavascript 回的是 JSON 文本：布尔是 true/false，字符串会带引号，两种都认 */
    static boolean isTrue(String value) {
        if (value == null) return false;
        String v = value.trim();
        if (v.length() >= 2 && v.charAt(0) == '"') {
            v = v.substring(1, v.length() - 1);
        }
        return "true".equalsIgnoreCase(v);
    }

    @Override
    protected void onDestroy() {
        if (fileChooser != null) {
            fileChooser.cancelPending();
            fileChooser = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
