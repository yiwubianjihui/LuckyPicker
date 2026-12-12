package com.luckypicker.app;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Toast;


/**
 * 网页端 &lt;input type="file"&gt; → 系统文件选择器（导入名单用）。
 * 说明：必须是独立顶层类，本仓库的 d8（build-tools 34.0.0 / R8 8.2.2）对
 * MainActivity 的内部类会报 "Compilation failed with an internal error"（Bridge 同理）。
 * 关键约束：无论成功、失败还是用户取消，都必须且只能回调一次 ValueCallback，
 * 漏回调会让 WebView 认为选择器仍开着，之后点「导入」永久无响应。
 */
public class FileChooserClient extends WebChromeClient {
    /** startActivityForResult 的请求码 */
    public static final int REQ_PICK_FILE = 0x4C01;
    /** 名单可选的类型；个别 ROM 不认办公 MIME，故用「全部类型」兜底并追加 octet-stream */
    private static final String[] MIME_TYPES = new String[]{
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel",
            "text/csv",
            "application/csv",
            "application/json",
            "text/plain",
            "application/octet-stream"};

    private final MainActivity activity;
    private ValueCallback<Uri[]> pending;

    public FileChooserClient(MainActivity activity) {
        this.activity = activity;
    }

    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        cancelPending();
        pending = callback;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType("*/*");
        pick.putExtra(Intent.EXTRA_MIME_TYPES, MIME_TYPES);
        try {
            activity.startActivityForResult(Intent.createChooser(pick, "选择名单文件"), REQ_PICK_FILE);
            return true;
        } catch (Exception e) {
            cancelPending();
            Toast.makeText(activity, "没有可用的文件选择器", Toast.LENGTH_SHORT).show();
            return true;
        }
    }

    /**
     * MainActivity.onActivityResult 转发过来。
     * 返回 true 表示这一条是我们消费的。
     */
    public boolean handleResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_PICK_FILE) return false;
        ValueCallback<Uri[]> cb = pending;
        pending = null;
        if (cb == null) return true;
        cb.onReceiveValue(pickUris(resultCode, data));
        return true;
    }

    /** 单选优先取 data，部分文件管理器只给 ClipData；都没给就是取消 → null */
    private static Uri[] pickUris(int resultCode, Intent data) {
        if (resultCode != android.app.Activity.RESULT_OK || data == null) return null;
        Uri single = data.getData();
        if (single != null) return new Uri[]{single};
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            Uri first = clip.getItemAt(0).getUri();
            if (first != null) return new Uri[]{first};
        }
        return null;
    }

    /** Activity 销毁或选择器被打断时收尾，避免留下悬空回调 */
    public void cancelPending() {
        if (pending != null) {
            ValueCallback<Uri[]> cb = pending;
            pending = null;
            cb.onReceiveValue(null);
        }
    }
}
