// ================================================================
// ClassIslandPush.cs — 抽完立刻通知 ClassIsland（可选功能）
//
//   为什么要有这一层：
//     ClassExland（ClassIsland 插件）原本只能每 2 秒轮询 history.json，
//     抽完到广播之间有 0~2 秒的可见延迟。这里让 LuckyPicker 抽完立刻推一条，
//     延迟基本降到管道往返（毫秒级）。
//
//   通道：ClassExland 插件的本机命名管道（与它的 cex CLI 完全同一条）。
//     · 管道名与令牌在 %LOCALAPPDATA%\ClassExland\bridge-endpoint.json，
//       该文件由插件写入并限制为「仅当前用户可读」，同用户的进程读得到。
//     · 协议：连上 → 写一行令牌 → 读一行 OK → 写一行 JSON 请求 → 读一行 JSON 响应。
//
//   安全与容错：
//     · 只连本机命名管道，不监听端口、不发网络请求。
//     · 插件没装 / 没开 / 文件不存在 → 静默跳过，绝不影响摇人本身。
//     · 超时 1 秒，失败只记日志。
//     · 带 id（时间+内容），插件侧幂等去重，重试不会播两遍。
// ================================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace LuckyPickerWpf
{
    public static class ClassIslandPush
    {
        /// <summary>总开关（可在配置里关掉；默认关，避免用户没装插件时做无用功）。</summary>
        public static bool Enabled { get; set; }

        static readonly object sync = new object();
        static string? cachedPipe;
        static string? cachedToken;
        static DateTime cachedAt = DateTime.MinValue;

        static string EndpointFile
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ClassExland", "bridge-endpoint.json");
            }
        }

        /// <summary>抽完调用：把抽到的名字推给 ClassIsland。失败不影响任何主流程。</summary>
        public static void Push(string namesText, string id)
        {
            if (!Enabled || string.IsNullOrWhiteSpace(namesText)) return;
            // 放到线程池，UI 线程绝不因为连管道而卡顿。
            Task.Run(() =>
            {
                try { PushCore(namesText, id); }
                catch (Exception ex) { App.Log("CIPUSH-EX: " + ex.Message); }
            });
        }

        static void PushCore(string namesText, string id)
        {
            if (!TryGetEndpoint(out var pipe, out var token)) return;

            using var client = new NamedPipeClientStream(".", pipe, PipeDirection.InOut, PipeOptions.None);
            client.Connect(1000);

            using var reader = new StreamReader(client, new UTF8Encoding(false), false, 1024, leaveOpen: true);
            using var writer = new StreamWriter(client, new UTF8Encoding(false), 1024, leaveOpen: true)
            {
                AutoFlush = true
            };

            writer.WriteLine(token);
            var accept = reader.ReadLine();
            if (!string.Equals(accept, "OK", StringComparison.Ordinal))
            {
                App.Log("CIPUSH-DENIED: " + (accept ?? "(null)"));
                return;
            }

            var payload = JsonSerializer.Serialize(new
            {
                command = "lucky.push",
                args = new Dictionary<string, string?>
                {
                    ["text"] = namesText,
                    ["id"] = id
                },
                source = "luckypicker",
                apply = true,
                dryRun = false
            });
            writer.WriteLine(payload);

            var resp = reader.ReadLine();
            App.Log("CIPUSH-OK: " + namesText + " => " + (resp ?? "(null)"));
        }

        /// <summary>读端点文件；缓存 30 秒，插件重装换了管道名也能自己恢复。</summary>
        static bool TryGetEndpoint(out string pipe, out string token)
        {
            lock (sync)
            {
                if (cachedPipe != null && cachedToken != null &&
                    (DateTime.UtcNow - cachedAt).TotalSeconds < 30)
                {
                    pipe = cachedPipe;
                    token = cachedToken;
                    return true;
                }

                pipe = "";
                token = "";
                try
                {
                    if (!File.Exists(EndpointFile)) return false;
                    using var doc = JsonDocument.Parse(File.ReadAllText(EndpointFile));
                    var root = doc.RootElement;
                    var p = root.TryGetProperty("pipeName", out var pe) ? pe.GetString() : null;
                    var t = root.TryGetProperty("token", out var te) ? te.GetString() : null;
                    if (string.IsNullOrWhiteSpace(p) || string.IsNullOrWhiteSpace(t)) return false;

                    cachedPipe = pipe = p!;
                    cachedToken = token = t!;
                    cachedAt = DateTime.UtcNow;
                    return true;
                }
                catch (Exception ex)
                {
                    App.Log("CIPUSH-ENDPOINT-EX: " + ex.Message);
                    return false;
                }
            }
        }
    }
}
