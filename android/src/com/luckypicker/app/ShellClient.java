package com.luckypicker.app;

import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.Locale;

/**
 * 导航守卫：包内资源交给 WebView，主框架的 http(s) 链接交给外部浏览器。
 * 说明：独立顶层类（内部类会让本仓库的 d8 报 internal error，见 Bridge 的同款注释）。
 * 两个 shouldOverrideUrlLoading 重载都要覆写：新内核只调 WebResourceRequest 版，
 * 只写 String 版等于没写，点外链会在 WebView 里原地打转。
 */
public class ShellClient extends WebViewClient {
    private final MainActivity activity;

    public ShellClient(MainActivity activity) {
        this.activity = activity;
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return route(url, true);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return true;
        return route(request.getUrl().toString(), request.isForMainFrame());
    }

    /** true = 原生已接管（外部浏览器或直接拒绝），false = 继续由 WebView 加载 */
    private boolean route(String url, boolean mainFrame) {
        if (url == null) return true;
        String low = url.toLowerCase(Locale.ROOT);
        if (low.startsWith("file:///android_asset/")) return false;
        if (mainFrame && MainActivity.isHttpUrl(url)) activity.openExternal(url);
        return true;
    }
}
