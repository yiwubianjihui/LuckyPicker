// ================================================================
// SelfTest.cs — 应用内自检（仅当命令行带 --selftest <输出文件> 时执行）
//
// 目的：在无头/无法可靠模拟鼠标点击的环境里，仍然能对"设置项即时生效、
//       面板 toggle、子窗口随父关闭、托盘菜单坐标换算"等行为做可复现验证。
// 不影响正常启动路径（不带该参数时完全不执行）。
// ================================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace LuckyPickerWpf
{
    public static class SelfTest
    {
        static readonly List<string> Lines = new();
        static void A(string name, bool ok, string detail = "")
            => Lines.Add((ok ? "PASS" : "FAIL") + "\t" + name + "\t" + detail);

        static void Info(string text) => Lines.Add("INFO\t" + text);

        // 自检会改动配置（球大小 / 固定 / 位置 / 默认班级），结束后必须原样还原，避免污染用户设置
        static int origDiameter, origX, origY;
        static bool origPinned, origVisible;
        static string origDefaultClass = "";

        public static void Run(MainWindow win, string outPath)
        {
            origDiameter = AppConfig.BallDiameter;
            origPinned = AppConfig.BallPinned;
            origVisible = AppConfig.BallVisible;
            origX = AppConfig.BallX;
            origY = AppConfig.BallY;
            origDefaultClass = AppConfig.DefaultClassId;
            try
            {
                Execute(win, outPath);
            }
            catch (Exception ex)
            {
                A("自检未抛异常", false, ex.ToString().Split('\n')[0]);
            }
            finally
            {
                try
                {
                    AppConfig.BallDiameter = origDiameter;
                    AppConfig.BallPinned = origPinned;
                    AppConfig.BallVisible = origVisible;
                    AppConfig.BallX = origX;
                    AppConfig.BallY = origY;
                    AppConfig.DefaultClassId = origDefaultClass;
                    AppConfig.Save();
                    win.RestoreBallForTest(origX, origY);
                    Info($"已还原用户配置：diameter={origDiameter} pinned={origPinned} visible={origVisible} pos=({origX},{origY}) defaultClass={(string.IsNullOrEmpty(origDefaultClass) ? "(未设置)" : "已设置")}");
                }
                catch { }
                try { File.WriteAllLines(outPath, Lines, Encoding.UTF8); } catch { }
            }
        }

        static void Pump(int ms)
        {
            var frame = new DispatcherFrame();
            var t = new DispatcherTimer(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(ms) };
            t.Tick += (s, e) => { t.Stop(); frame.Continue = false; };
            t.Start();
            Dispatcher.PushFrame(frame);
        }

        static void RunCoreChecks()
        {
            var core = new LuckyCore();
            core.Load(new DataFile
            {
                students = new List<Student>
                {
                    new() { name = "甲", classId = "1", gender = "男" },
                    new() { name = "乙", classId = "1", gender = "女" },
                    new() { name = "丙", classId = "1", gender = "male" }
                }
            });
            core.SetGender("male");
            A("核心：中文与英文男性数据均可筛选", core.GetCandidates().Count == 2 && core.GetCandidates().All(s => s.gender == "male"));
            core.SetGender("female");
            A("核心：中文女性数据自动规范化", core.GetCandidates().Count == 1 && core.GetCandidates()[0].name == "乙");
            A("核心：导入性别格式统一", ImportUtil.NormalizeGender("男生") == "male" && ImportUtil.NormalizeGender("女") == "female");
            A("读音：多音字候选与同音字改写", NameReading.SelfTest(out string readingDetail), readingDetail);
            try
            {
                string readingJson = System.Text.Json.JsonSerializer.Serialize(new DataFile
                {
                    students = new List<Student> { new() { name = "曾小乐", classId = "1", reading = "增小月" } }
                });
                var readingBack = System.Text.Json.JsonSerializer.Deserialize<DataFile>(readingJson);
                A("读音：随名单 JSON 保存与读取", readingBack?.students.Count == 1
                  && readingBack.students[0].reading == "增小月"
                  && NameReading.Spoken(readingBack.students[0]) == "增小月");
            }
            catch (Exception ex) { A("读音：随名单 JSON 保存与读取", false, ex.Message); }

            core.SetGender("all");
            var picked = core.PickMulti(3);
            A("核心：连抽不重复", picked.Count == 3 && picked.Select(s => s.name).Distinct().Count() == 3);
            A("核心：不重复池用完后自动重置", core.PickOne() != null && core.remainPool.Count == 2);

            var singleHistory = MainWindow.CreateDrawHistory("1", new[] { "甲" });
            var multiHistory = MainWindow.CreateDrawHistory("1", new[] { "甲", "乙", "丙" }, multi: true);
            A("统计：单抽与连抽均保存结构化姓名",
              singleHistory.names.SequenceEqual(new[] { "甲" })
              && multiHistory.names.SequenceEqual(new[] { "甲", "乙", "丙" })
              && multiHistory.text.StartsWith("连抽：", StringComparison.Ordinal));

            string statsTemp = Path.Combine(Path.GetTempPath(), "lucky-picker-stats-" + Guid.NewGuid().ToString("N") + ".json");
            try
            {
                DrawStatisticsStore.Clear(statsTemp);
                A("统计：首次累加单人抽取", DrawStatisticsStore.Add(singleHistory, statsTemp));
                A("统计：连抽每人各计一次", DrawStatisticsStore.Add(multiHistory, statsTemp));
                var stats = DrawStatisticsStore.Load(statsTemp);
                A("统计：重复命中按次数累计且可重新读取",
                  stats.Count == 3
                  && stats.Single(x => x.name == "甲").count == 2
                  && stats.Single(x => x.name == "乙").count == 1
                  && stats.Single(x => x.name == "丙").count == 1,
                  "甲=2 乙=1 丙=1");
                A("统计：编号抽取不计入人员次数",
                  DrawStatisticsStore.Add(new HistoryEntry
                  {
                      time = "2026-11-26 00:00:00",
                      text = "编号：7",
                      classId = "1",
                  }, statsTemp)
                  && DrawStatisticsStore.Load(statsTemp).Sum(x => x.count) == 4);
                A("统计：班级相同姓名不会串班",
                  DrawStatisticsStore.Add(MainWindow.CreateDrawHistory("2", new[] { "甲" }), statsTemp)
                  && DrawStatisticsStore.Load(statsTemp).Count(x => x.name == "甲") == 2);

                File.WriteAllText(statsTemp, "{broken", new UTF8Encoding(false));
                string corrupt = File.ReadAllText(statsTemp);
                A("统计：损坏文件不会被静默覆盖",
                  DrawStatisticsStore.Load(statsTemp).Count == 0 && DrawStatisticsStore.LastError != null
                  && !DrawStatisticsStore.Add(singleHistory, statsTemp)
                  && File.ReadAllText(statsTemp) == corrupt);
                DrawStatisticsStore.Clear(statsTemp);
                A("统计：重置后为空", DrawStatisticsStore.Load(statsTemp).Count == 0 && DrawStatisticsStore.LastError == null);
            }
            catch (Exception ex) { A("统计：持久化与异常保护", false, ex.Message); }
            finally
            {
                try { File.Delete(statsTemp); } catch { }
                DrawStatisticsStore.Load();
            }

            string temp = Path.Combine(Path.GetTempPath(), "lucky-picker-selftest-" + Guid.NewGuid().ToString("N") + ".json");
            try
            {
                JsonStorage.WriteAtomic(temp, "{\"value\":1}");
                JsonStorage.WriteAtomic(temp, "{\"value\":2}");
                using var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(temp));
                A("核心：JSON 原子写入与替换", doc.RootElement.GetProperty("value").GetInt32() == 2);
            }
            catch (Exception ex) { A("核心：JSON 原子写入与替换", false, ex.Message); }
            finally { try { File.Delete(temp); } catch { } }

            A("版本：1.2.4+26 可提取构建号", UpdateManager.ExtractLastInt("1.2.4+26") == 26);
            A("版本：构建号与显示版本一致", AppVersion.Build == UpdateManager.ExtractLastInt(AppVersion.Display),
              "Build=" + AppVersion.Build + " Display=" + AppVersion.Display);
            var update = UpdateManager.ParseJson("{\"version\":\"9.9.9+999\",\"build\":999,\"setupUrl\":\"https://example.com/setup.exe\",\"setupSha256\":\"ABC123\"}");
            A("更新：解析安装直链与 SHA-256", update.Success && update.HasUpdate && update.SetupUrl == "https://example.com/setup.exe" && update.SetupSha256 == "abc123");
            A("更新：拒绝 HTTP 下载地址", UpdateManager.ParseJson("{\"version\":\"1.0+19\",\"url\":\"http://example.com/setup.exe\"}").DownloadUrl == "");
            A("更新：拒绝 HTTP 检查接口", !UpdateManager.Check("http://example.com/update.json").Success);
            A("语音：可取消默认输出设备静音", AudioUnmute.DefaultOutput(), AudioUnmute.LastError);
            A("语音：连抽 MP3 合并可识别帧格式并剥离 ID3", TtsEngine.Mp3ParserSelfTest(),
              "MPEG-1 44.1kHz 与 MPEG-2 24kHz 帧长/声道/标签剥离");
            A("语音：连抽 WAV 裁剪首尾静音并无缝拼接", TtsEngine.WavSequenceSelfTest(out string wavDetail), wavDetail);
            A("名单导入：表头/列匹配/去重/JSON/CSV/模板",
              RosterImport.SelfTest(out string rosterDetail), rosterDetail);
        }

        static void Execute(MainWindow win, string outPath)
        {
            RunCoreChecks();
            var src = PresentationSource.FromVisual(win);
            double scale = 1.0;
            if (src?.CompositionTarget != null) scale = src.CompositionTarget.TransformToDevice.M11;
            Info("DPI 缩放系数=" + scale.ToString("F3"));

            var screenH = System.Windows.Forms.Screen.PrimaryScreen.Bounds.Height;
            var screenW = System.Windows.Forms.Screen.PrimaryScreen.Bounds.Width;

            // ---------- 3. 悬浮球大小：即时生效 + 持久化 ----------
            int oldD = AppConfig.BallDiameter;
            AppConfig.BallDiameter = 120;
            win.ApplyBallSettings();
            Pump(120);
            double applied = win.BallDiameterForTest;
            A("3a 球大小即时生效(120)", Math.Abs(applied - 120) < 0.5, "ballDiameter=" + applied);

            AppConfig.Save();
            Pump(80);
            int persisted = ReadConfigInt("ballDiameter");
            A("3b 球大小已持久化(120)", persisted == 120, "config.ballDiameter=" + persisted);

            AppConfig.BallDiameter = 80;
            win.ApplyBallSettings();
            Pump(120);
            A("3c 球大小即时生效(80)", Math.Abs(win.BallDiameterForTest - 80) < 0.5,
              "ballDiameter=" + win.BallDiameterForTest);

            AppConfig.BallDiameter = oldD;
            win.ApplyBallSettings();
            Pump(80);

            // ---------- 1. 悬浮球外观：浅色 + 投影留白 ----------
            A("1a 球体投影留白足够（阴影不被窗口裁掉）", win.BallShadowPadForTest >= 7.5,
              "留白=" + win.BallShadowPadForTest.ToString("F1") + " DIP（旧实现仅 3 DIP，12px 投影被裁）");
            A("1b 球体配色偏浅（低干扰）", win.BallBrushLuminanceForTest > 0.7,
              "渐变平均亮度=" + win.BallBrushLuminanceForTest.ToString("F2") + "（旧深蓝约 0.35）");

            // 1c 空闲变淡：4s 后明显变淡，任何交互都能立即恢复
            bool oldPinForIdle = AppConfig.BallPinned;
            AppConfig.BallPinned = false;
            win.ApplyBallSettings();      // 未固定才会闲时变淡
            Pump(200);
            win.BallTouchForTest();
            Pump(300);
            double awake = win.BallOpacityForTest;
            Pump(5600);
            double dimmed = win.BallOpacityForTest;
            win.BallTouchForTest();
            Pump(600);
            double restored = win.BallOpacityForTest;
            A("1c 空闲变淡生效且可被交互恢复",
              awake > 0.95 && dimmed < 0.5 && restored > 0.9,
              $"触发后={awake:F2} → 空闲5.6s={dimmed:F2} → 交互后={restored:F2}");
            AppConfig.BallPinned = oldPinForIdle;
            win.ApplyBallSettings();
            Pump(150);

            // 1d 悬浮球必须落在屏幕工作区内（DIP）。
            // 旧实现把设备像素的 WorkingArea 与 DIP 的窗口坐标混用，
            // 125% 缩放下会把球吸到屏幕外（x≈1500..1612 > 1536 DIP）；
            // 另需排除 AppConfig 的 (-1,-1) 未设置哨兵。
            {
                double bl = win.BallLeftForTest, bt = win.BallTopForTest, bw2 = win.BallWidthForTest;
                double dw = screenW / scale, dh = screenH / scale;
                bool onScreen = bl + bw2 > 24 && bl <= dw - 24 && bt + bw2 > 24 && bt <= dh - 24;
                A("1d 悬浮球位置在屏幕工作区内（DIP 未与设备像素混用）", onScreen,
                  $"ball=({bl:F0},{bt:F0},{bw2:F0}) 屏幕DIP={dw:F0}x{dh:F0}");
            }

            // 悬浮球外观截图（浅色 + 留白投影，衬灰底便于观察）
            try
            {
                string ballShot = Path.Combine(Path.GetDirectoryName(outPath) ?? ".", "ball.png");
                var ballWin = win.BallWindowForTest;
                if (ballWin != null) A("截图 悬浮球", SaveShotPadded(ballWin, ballShot, 18, Color.FromRgb(0xEE, 0xF2, 0xF7)), ballShot);
            }
            catch { }

            // ---------- 8. 固定悬浮球：抽完不贴边 + 始终可交互（但闲时仍渐隐） ----------
            bool oldPin = AppConfig.BallPinned;
            AppConfig.BallPinned = true;
            win.ApplyBallSettings();
            Pump(120);
            A("8a 固定状态已应用", win.BallIsPinnedForTest, "pinned=" + win.BallIsPinnedForTest);

            // 固定时应跳过"抽完贴边收起"（返回前不启动定时器，位置不变）
            double left0 = win.BallLeftForTest, top0 = win.BallTopForTest;
            win.BallAutoHideForTest();
            Pump(3600);   // 超过 3s 自动收起延时
            bool samePos = Math.Abs(win.BallLeftForTest - left0) < 1.5 && Math.Abs(win.BallTopForTest - top0) < 1.5;
            A("8b 固定时抽完不贴边收起", samePos, $"L {left0:F0}->{win.BallLeftForTest:F0} T {top0:F0}->{win.BallTopForTest:F0}");

            // 固定状态同样应空闲渐隐（视觉减扰），且必须保持可交互 —— 这是"固定后渐隐失效"的修复点
            win.BallHoverForTest(false);
            win.BallTouchForTest();
            Pump(400);
            double pinAwake = win.BallOpacityForTest;
            Pump(5600);
            double pinDim = win.BallOpacityForTest;
            bool pinInteractive = win.BallInteractiveForTest;
            A("8c 固定时同样空闲渐隐（不再跳过渐隐）",
              pinAwake > 0.95 && pinDim < 0.5,
              $"固定后 触发={pinAwake:F2} → 空闲5.6s={pinDim:F2}（旧实现在此恒为 1.00）");
            A("8d 渐隐期间仍保持可交互（窗口可见+可命中）", pinInteractive,
              "visible=" + pinInteractive);
            // 渐隐态外观截图（对比用）
            try
            {
                string dimShot = Path.Combine(Path.GetDirectoryName(outPath) ?? ".", "ball_dimmed.png");
                var bw3 = win.BallWindowForTest;
                if (bw3 != null) A("截图 悬浮球(渐隐态)", SaveShotPadded(bw3, dimShot, 18, Color.FromRgb(0xEE, 0xF2, 0xF7)), dimShot);
            }
            catch { }

            // 悬停在球上时不应渐隐
            win.BallHoverForTest(true);
            Pump(5200);
            double hoverOpacity = win.BallOpacityForTest;
            win.BallHoverForTest(false);
            A("8e 鼠标悬停时不渐隐（移入即保持清晰）", hoverOpacity > 0.95,
              "hover 5.2s 后 opacity=" + hoverOpacity.ToString("F2"));

            AppConfig.BallPinned = false;
            win.ApplyBallSettings();
            win.BallHoverForTest(false);
            win.BallTouchForTest();
            Pump(5600);
            A("8f 取消固定后同样闲时渐隐", win.BallOpacityForTest < 0.95,
              "opacity=" + win.BallOpacityForTest.ToString("F2"));
            AppConfig.BallPinned = oldPin;
            win.ApplyBallSettings();
            win.BallTouchForTest();
            Pump(80);

            // ---------- 9. 悬浮球动效结构 + 动画真的在跑 ----------
            A("9a 球体带缩放变换(动效载体)", win.BallHasScaleForTest, "RenderTransform=TransformGroup+ScaleTransform");
            win.BallShowPickedForTest("测试");
            Pump(110);
            double scMid = win.BallScaleForTest;      // 弹跳过程中应 >1
            Pump(500);
            double scEnd = win.BallScaleForTest;      // 动画结束后回到 1
            A("9b 抽中弹跳动画实际运行", scMid > 1.02 && Math.Abs(scEnd - 1.0) < 0.06,
              $"t=110ms scale={scMid:F2}(>1) -> t=610ms scale={scEnd:F2}(≈1)");

            // ---------- 7. 点击悬浮球 → 面板 toggle + 位置贴近悬浮球 ----------
            // 先确保球可见（否则面板会退回屏幕居中）
            AppConfig.BallVisible = true;
            win.ApplyBallSettings();
            Pump(320);
            double bx = win.BallLeftForTest, by = win.BallTopForTest, bw = win.BallWidthForTest;

            bool before = BallQuickPanel.IsOpen;
            win.BallPanelToggleForTest();     // 打开
            Pump(320);
            bool opened = BallQuickPanel.IsOpen;
            var panelPos = MainWindow.BallPanelPosForTest;
            // 面板外观截图
            try
            {
                string panelShot = Path.Combine(Path.GetDirectoryName(outPath) ?? ".", "ball_panel.png");
                var pw = BallQuickPanel.CurrentWindowForTest;
                if (pw != null) A("截图 快捷面板", SaveShotPadded(pw, panelShot, 18, Color.FromRgb(0xEE, 0xF2, 0xF7)), panelShot);
            }
            catch { }
            // 面板打开期间不应渐隐（用户正在操作）。
            //
            // 注意：快捷面板是"失焦即自动收起"的设计，而自动化环境里焦点可能被系统抢走，
            // 导致面板在下面的长泵送中提前关闭 —— 那样球体就会照常渐隐，断言偶发翻转。
            // 因此这里最多重试 3 次，且只在"整段期间面板始终开着"时才认可结果。
            bool panelHeld = false;
            double panelOpenOpacity = 1;
            for (int attempt = 0; attempt < 3 && !panelHeld; attempt++)
            {
                if (!BallQuickPanel.IsOpen) { Pump(500); win.BallPanelToggleForTest(); Pump(320); }
                if (!BallQuickPanel.IsOpen) continue;
                win.BallTouchForTest();
                Pump(5600);
                panelOpenOpacity = win.BallOpacityForTest;
                panelHeld = BallQuickPanel.IsOpen;      // 全程保持打开才算有效
            }
            A("7b 快捷面板打开期间不渐隐（保持可见）", panelHeld && panelOpenOpacity > 0.95,
              $"面板全程保持打开且空闲 5.6s 后 opacity={panelOpenOpacity.ToString("F2")}");

            // 同样先确保面板是开着的，否则"再点一次"会变成"打开"而不是"收起"。
            if (!BallQuickPanel.IsOpen) { Pump(500); win.BallPanelToggleForTest(); Pump(400); }
            bool openBeforeSecond = BallQuickPanel.IsOpen;
            win.BallPanelToggleForTest();     // 再点 → 收起
            Pump(300);
            bool closed = !BallQuickPanel.IsOpen;
            A("7 面板 toggle（开→再点收起）", !before && opened && openBeforeSecond && closed,
              $"before={before} opened={opened} openBefore2nd={openBeforeSecond} closedAfter2nd={closed}");

            // 面板应紧贴悬浮球（水平间距 ≈ 10 DIP），而不是漂到屏幕其他位置
            bool besideOk = false;
            string besideDetail = "panelPos=null";
            if (panelPos.HasValue)
            {
                double panelW = 208;   // 卡片 188 + 左右各 10 留白
                double gapRight = panelPos.Value.X - (bx + bw);
                double gapLeft = bx - (panelPos.Value.X + panelW);
                double vCenter = panelPos.Value.Y;
                bool gapOk = Math.Abs(gapRight - 10) < 4 || Math.Abs(gapLeft - 10) < 4;
                bool vOk = vCenter > by - 200 && vCenter < by + bw + 200;
                besideOk = gapOk && vOk;
                besideDetail = $"panel=({panelPos.Value.X:F0},{panelPos.Value.Y:F0}) ball=({bx:F0},{by:F0},{bw:F0}) " +
                               $"gapR={gapRight:F0} gapL={gapLeft:F0}";
            }
            A("4 快捷面板位置紧贴悬浮球（不漂移）", besideOk, besideDetail);

            // 4b 悬浮球右键菜单同样应贴在球旁
            //    ⚠️ 断言一律用 **Win32 实测的真实屏幕矩形**（ActualRectPx / BallWindowRectPx），
            //    不能用 LastScreenOffset —— 那是我们自己算出来的目标值。旧实现里目标值一直是对的，
            //    是 Popup 没有照着摆，于是自检 43/43 全过、用户看到的菜单却跑到了屏幕左上角。
            //    （教训与 Blog App 那轮一致：别断言自己假设可靠的中间信号，要断言最终产物。）
            var ballMenu = win.BallContextMenuForTest();
            Pump(260);
            var ballRect = win.BallWindowRectPxForTest;
            var bmRect = ballMenu?.ActualRectPx() ?? new Rect(0, 0, 0, 0);
            bool ballMenuOk = false;
            string bmDetail = "ballMenu=null";
            if (ballMenu != null && bmRect.Width > 0 && ballRect.Width > 0)
            {
                double gapR = bmRect.Left - ballRect.Right;
                double gapL = ballRect.Left - bmRect.Right;
                bool gapOk = Math.Abs(gapR - 10 * scale) < 8 * scale || Math.Abs(gapL - 10 * scale) < 8 * scale;
                bool vOk = bmRect.Top + bmRect.Height > ballRect.Top - 260 * scale
                        && bmRect.Top < ballRect.Bottom + 120 * scale;
                bool onScreen = bmRect.Left >= 0 && bmRect.Top >= 0
                             && bmRect.Right <= screenW && bmRect.Bottom <= screenH;
                ballMenuOk = gapOk && vOk && onScreen;
                bmDetail = $"实测菜单矩形=({bmRect.Left:F0},{bmRect.Top:F0},{bmRect.Width:F0}×{bmRect.Height:F0})px " +
                           $"球=({ballRect.Left:F0},{ballRect.Top:F0},{ballRect.Width:F0})px gapR={gapR:F0} gapL={gapL:F0}";
            }
            A("4b 悬浮球右键菜单贴在球旁（Win32 实测矩形）", ballMenuOk, bmDetail);
            try { ballMenu?.Close(); } catch { }
            Pump(150);

            // 4c 悬浮球模糊修复：球体自身绝不能挂 Effect。
            //    Effect 会把球体（渐变 + 1px 白描边 + 「摇」字）先渲染成一张中间位图再合成，
            //    而球还要被 RenderTransform 缩放、窗口还要被亚像素移动 ⇒ 位图被反复重采样 ⇒ 发虚。
            //    投影改由独立纯色层承担（它没有细节可丢）。
            A("4c 球体自身不挂 Effect，投影由独立层承担",
              !win.BallHasOwnEffectForTest && win.BallShadowHasEffectForTest && win.BallShadowSharesTransformForTest,
              $"球体Effect={win.BallHasOwnEffectForTest}(应False) 投影层Effect={win.BallShadowHasEffectForTest}(应True) " +
              $"共用变换={win.BallShadowSharesTransformForTest}(应True)");

            // 4d 窗口必须落在整数设备像素上 —— 含透明通道的窗口在非整像素位置会被 DWM 重采样，
            //    125% 缩放下 1 设备像素 = 0.8 DIP，Left 只要不是 0.8 的整数倍就中招。
            A("4d 悬浮球窗口对齐整数设备像素",
              win.BallOnWholePixelForTest,
              $"Left={win.BallLeftForTest:F2} Top={win.BallTopForTest:F2} scale={win.BallDpiScaleForTest:F2} " +
              $"⇒ Left×scale={win.BallLeftForTest * win.BallDpiScaleForTest:F3}(应为整数)");

            // ---------- 2. 托盘菜单：贴图标弹出 + 向上翻转 ----------
            // ⚠️ 全部用 **Win32 实测的真实屏幕矩形**（设备像素）断言。
            //    旧实现用 LastScreenOffset（我们自己算的目标值）断言，于是"目标对、实际错"
            //    的 bug 一路绿灯通过 —— 用户看到的正是这个：菜单跑到屏幕左上角。
            int cx = screenW - 60, cy = screenH - 24;         // 模拟托盘图标位置（右下角，设备像素）
            var trayMenu = win.ShowTrayMenuForTest(cx, cy);
            Pump(260);
            var tr = trayMenu?.ActualRectPx() ?? new Rect(0, 0, 0, 0);
            bool has = trayMenu != null && tr.Width > 0;

            // 2a 核心回归：菜单必须贴着托盘图标，而不是缩到屏幕左上角
            bool nearIcon = has && (Math.Abs(tr.Left - cx) < 8 * scale || Math.Abs(tr.Right - cx) < 8 * scale);
            A("2a 托盘菜单贴着托盘图标（Win32 实测，非左上角）", nearIcon,
              has ? $"实测菜单矩形 x∈[{tr.Left:F0},{tr.Right:F0}]px 图标x={cx}px 菜单=({tr.Left:F0},{tr.Top:F0},{tr.Width:F0}×{tr.Height:F0})"
                  : "菜单未落地");

            // 2b 底部托盘 → 菜单应向上翻转；2c 且完整落在屏幕内
            bool aboveCursor = has && tr.Bottom <= cy;
            bool insideScreen = has && tr.Left >= 0 && tr.Top >= 0 && tr.Right <= screenW && tr.Bottom <= screenH;
            A("2b 底部托盘菜单向上翻转（实测底边在图标上方）", aboveCursor && insideScreen,
              has ? $"菜单底边={tr.Bottom:F0}px ≤ 图标y={cy}px；矩形=({tr.Left:F0},{tr.Top:F0})–({tr.Right:F0},{tr.Bottom:F0}) 屏幕={screenW}×{screenH}"
                  : "菜单未落地");

            win.HideTrayMenuForTest();
            var reopened = win.ShowTrayMenuForTest(cx, cy);
            A("2c 失焦自动关闭后下一次右键可直接重开", reopened != null && reopened.IsOpen,
              "isOpen=" + (reopened?.IsOpen ?? false));
            win.CloseTrayMenuForTest();

            var cursorMenu = win.ShowTrayMenuAtCursorForTest(cx, cy);
            var cr = cursorMenu?.ActualRectPx() ?? new Rect(0, 0, 0, 0);
            bool cursorNear = cursorMenu != null && cr.Width > 0 &&
                (Math.Abs(cr.Left - cx) < 8 * scale || Math.Abs(cr.Right - cx) < 8 * scale) && cr.Bottom <= cy;
            A("2d 实际右键读取当前光标坐标（不使用失效事件坐标）", cursorNear,
              $"菜单=({cr.Left:F0},{cr.Top:F0},{cr.Width:F0}×{cr.Height:F0}) 光标=({cx},{cy})");
            win.CloseTrayMenuForTest();

            // 3b/3c 关键回归：主窗口"关闭到托盘"（Hide）后，菜单仍须正确定位 ——
            //        这正是最初用 MainWindow 当 Popup 锚点而失效的场景。
            win.HideMainForTest();
            Pump(220);
            var trayMenu2 = win.ShowTrayMenuForTest(cx, cy);
            Pump(260);
            var tr2 = trayMenu2?.ActualRectPx() ?? new Rect(0, 0, 0, 0);
            bool has2 = trayMenu2 != null && tr2.Width > 0;
            bool nearIcon2 = has2 && (Math.Abs(tr2.Left - cx) < 8 * scale || Math.Abs(tr2.Right - cx) < 8 * scale);
            bool sane2 = has2 && tr2.Top >= 0 && tr2.Left >= 0 && tr2.Right <= screenW && tr2.Bottom <= screenH
                         && tr2.Bottom <= cy;
            A("3b 主窗口隐藏时菜单仍贴在托盘图标（不再依赖隐藏的 MainWindow）", sane2 && nearIcon2,
              has2 ? $"实测矩形=({tr2.Left:F0},{tr2.Top:F0},{tr2.Width:F0}×{tr2.Height:F0})px 图标x={cx}px"
                  : "菜单未落地（旧实现此场景失效）");
            win.CloseTrayMenuForTest();
            win.ShowMainForTest();
            Pump(220);

            // ---------- 1 + 4 + 6. 设置窗口 ----------
            win.OpenSettingsForTest();
            Pump(700);
            var sw = win.SettingsWindowForTest;
            A("1a 设置窗口已打开", sw != null && sw.IsVisible, sw == null ? "null" : "visible");
            if (sw != null)
                A("1a2 配色卡片已构建", sw.ThemeCardCountForTest == ThemeManager.All.Length,
                  "cards=" + sw.ThemeCardCountForTest + " all=" + ThemeManager.All.Length);

            if (sw != null)
            {
                int pageCount = win.SettingsPageCountForTest(sw);
                A("1b 设置窗口 3 个分类页", pageCount == 3, "pages=" + pageCount);

                bool noRosterNav = !win.SettingsHasNavTitleForTest(sw, "名单管理");
                bool noHistoryNav = !win.SettingsHasNavTitleForTest(sw, "抽选记录");
                A("1c 设置内不再有名单管理/抽选记录入口", noRosterNav && noHistoryNav,
                  "rosterNav=" + !noRosterNav + " historyNav=" + !noHistoryNav);

                var editor = win.BuildRosterEditorForTest();
                A("1c2 独立名单编辑器提供读音列与「设置读音」按钮", win.RosterEditorHasReadingUiForTest,
                  "读音列 + 设置读音…");
                string shotRoot = Path.GetDirectoryName(outPath) ?? ".";
                try
                {
                    editor.Show();
                    Pump(300);
                    A("1c3 名单编辑器可打开（新增学生/可编辑班级）", editor.IsVisible,
                      "rows=" + win.RosterEditorRowCountForTest);
                }
                finally { try { editor.Close(); } catch { } }
                Pump(200);

                // 导入窗口：用内置模板走一遍真实 UI（自动识别表头/列 + 统计）
                string importCsv = Path.Combine(Path.GetTempPath(),
                    "lucky-import-ui-" + Guid.NewGuid().ToString("N") + ".csv");
                try
                {
                    RosterTemplate.Save(importCsv);
                    var importDlg = new RosterImportDialog(win, importCsv, new DataFile());
                    importDlg.Show();
                    Pump(350);
                    string importSummary = importDlg.SummaryTextForTest;
                    A("名单导入窗口：模板识别、预览与统计",
                      importDlg.ImportEnabledForTest
                      && importSummary.Contains("有效 5 人")
                      && importDlg.PreviewRowsForTest >= 6,
                      importSummary + " · 预览 " + importDlg.PreviewRowsForTest + " 行");
                    A("截图 名单导入窗口",
                      SaveShot(importDlg, Path.Combine(shotRoot, "roster_import.png")),
                      Path.Combine(shotRoot, "roster_import.png"));
                    importDlg.Close();
                }
                catch (Exception ex) { A("名单导入窗口：模板识别、预览与统计", false, ex.Message); }
                finally { try { File.Delete(importCsv); } catch { } }
                Pump(200);

                // 主窗口截图（in-process，不依赖前台/截屏）
                A("截图 主窗口", SaveShot(win, Path.Combine(shotRoot, "main_window.png")),
                  Path.Combine(shotRoot, "main_window.png"));

                var strayEditor = Application.Current.Windows.OfType<Window>()
                    .FirstOrDefault(w => w.Title != null && w.Title.Contains("名单编辑") && !ReferenceEquals(w, sw));
                A("1d 没有弹出独立名单编辑窗口", strayEditor == null,
                  strayEditor == null ? "无独立窗口" : "发现 " + strayEditor.Title);

                bool rounded = win.SettingsNavRoundedForTest(sw);
                A("4 左栏选中项圆角（自定义 TreeViewItem 模板）", rounded, "CornerRadius=10 的选中 Border");

                // 2. 悬浮球大小单选：任意时刻只能勾选一项（此前每项 GroupName 唯一 → 全选）
                sw.ShowPageForTest(0);
                Pump(280);
                win.SettingsCheckBallSizeForTest(sw, 120);
                int c120 = win.SettingsBallSizeCheckedCountForTest(sw);
                win.SettingsCheckBallSizeForTest(sw, 80);
                int c80 = win.SettingsBallSizeCheckedCountForTest(sw);
                bool sizeApplied = Math.Abs(win.BallDiameterForTest - 80) < 0.5;
                A("2d 球大小单选互斥（切到大后选小，只勾一项）", c120 == 1 && c80 == 1,
                  $"选120后勾选数={c120}，再选80后勾选数={c80}（旧实现=2，全打勾）");
                A("2e 选中球大小即时生效", sizeApplied, "ballDiameter=" + win.BallDiameterForTest);
                double prevD = win.SettingsBallPreviewDiameterForTest(sw);
                A("5 设置页预览球随尺寸同步", Math.Abs(prevD - 80) < 0.5, "预览直径=" + prevD.ToString("F0"));

                // 状态栏不应把上一页的操作反馈带到别的页面上（旧实现会显示"悬浮球大小已更新为 80"）
                string staleText = win.SettingsStatusTextForTest(sw);      // 此时是变更尺寸后的反馈
                win.SettingsSwitchPageForTest(sw, 1);                       // 切到「语音」
                Pump(80);
                string voiceText = win.SettingsStatusTextForTest(sw);
                win.SettingsSwitchPageForTest(sw, 0);                       // 切回「常规」
                Pump(80);
                string backText = win.SettingsStatusTextForTest(sw);
                A("5b 切换分类页时状态栏跟随页面（不串台）",
                  !string.IsNullOrWhiteSpace(voiceText)
                  && voiceText != staleText
                  && !voiceText.Contains("悬浮球大小")
                  && !string.IsNullOrWhiteSpace(backText),
                  $"常规页='{staleText}' → 语音页='{voiceText}' → 切回='{backText}'");

                AppConfig.BallDiameter = oldD; AppConfig.Save(); win.ApplyBallSettings();
                Pump(150);

                // 逐页渲染截图（in-process RenderTargetBitmap，不依赖点击/前台）
                string shotDir = Path.Combine(Path.GetDirectoryName(outPath) ?? ".", "settings_shots");
                int shots = 0;
                for (int p = 0; p < 3; p++)
                {
                    sw.ShowPageForTest(p);
                    Pump(420);
                    if (SaveShot(sw, Path.Combine(shotDir, $"page{p}_{PageName(p)}.png"))) shots++;
                }
                sw.ShowPageForTest(0);
                Pump(250);
                A("截图 设置窗口 3 个分类页", shots == 3, shots + "/3 张 → " + shotDir);

                var readingDlg = ReadingDialog.Build(sw, "曾小乐", "增小月", _ => { }, _ => { });
                readingDlg.Show();
                Pump(350);
                bool readingVisible = readingDlg.IsVisible;
                bool readingShot = SaveShot(readingDlg, Path.Combine(shotRoot, "reading_dialog.png"));
                readingDlg.Close();
                Pump(120);
                A("截图 读音设置对话框（示例姓名）", readingVisible && readingShot,
                  Path.Combine(shotRoot, "reading_dialog.png"));

                // ---------- 11. 配色主题：切换即时生效 + 持久化 + 悬浮球同步 ----------
                string oldTheme = AppConfig.Theme;
                sw.ShowPageForTest(0);
                Pump(200);
                A("11a 设置页提供 3 套配色", sw.ThemeCardCountForTest == 3,
                  "cards=" + sw.ThemeCardCountForTest + " all=" + ThemeManager.All.Length);

                var mist = ThemeManager.Get("mist");
                bool pickedMist = sw.SelectThemeForTest("mist");
                Pump(1100);
                bool mistApplied = pickedMist && ThemeManager.Current.Id == "mist" && AppConfig.Theme == "mist";
                bool mistWindow = win.Background is SolidColorBrush wbMist && wbMist.Color == mist.Canvas;
                bool mistButton = win.PickBtn.Background is SolidColorBrush pbMist && pbMist.Color == mist.Accent;
                A("11b 切换「雾霭蓝」立即生效并写入配置", mistApplied && mistWindow && mistButton,
                  $"theme={ThemeManager.Current.Id} window={mistWindow} button={mistButton}");
                bool mistBall = win.BallTopColorForTest.HasValue && win.BallTopColorForTest.Value == mist.BallHi;
                A("11c 悬浮球同步换色（雾霭蓝）", mistBall,
                  "ballTop=" + (win.BallTopColorForTest?.ToString() ?? "null") + " 期望=" + mist.BallHi);
                A("截图 雾霭蓝主窗口", SaveShot(win, Path.Combine(shotRoot, "theme_mist_main.png")),
                  Path.Combine(shotRoot, "theme_mist_main.png"));
                A("截图 雾霭蓝设置页", SaveShot(sw, Path.Combine(shotRoot, "theme_mist_settings.png")),
                  Path.Combine(shotRoot, "theme_mist_settings.png"));

                var ink = ThemeManager.Get("ink");
                bool pickedInk = sw.SelectThemeForTest("ink");
                Pump(1100);
                bool inkApplied = pickedInk && ThemeManager.Current.Id == "ink" && AppConfig.Theme == "ink";
                bool inkWindow = win.Background is SolidColorBrush wbInk && wbInk.Color == ink.Canvas;
                bool inkButton = win.PickBtn.Background is SolidColorBrush pbInk && pbInk.Color == ink.Accent;
                bool inkBall = win.BallTopColorForTest.HasValue && win.BallTopColorForTest.Value == ink.BallHi;
                A("11d 切换「墨色极简」立即生效并写入配置", inkApplied && inkWindow && inkButton && inkBall,
                  $"theme={ThemeManager.Current.Id} window={inkWindow} button={inkButton} ball={inkBall}");
                A("截图 墨色极简主窗口", SaveShot(win, Path.Combine(shotRoot, "theme_ink_main.png")),
                  Path.Combine(shotRoot, "theme_ink_main.png"));
                A("截图 墨色极简设置页", SaveShot(sw, Path.Combine(shotRoot, "theme_ink_settings.png")),
                  Path.Combine(shotRoot, "theme_ink_settings.png"));

                bool pickedBack = sw.SelectThemeForTest(oldTheme);
                Pump(1100);
                string nowTheme = ThemeManager.Get(ThemeManager.Current.Id).Id;
                A("11e 恢复原配色并持久化", pickedBack && nowTheme == ThemeManager.Get(oldTheme).Id && AppConfig.Theme == nowTheme,
                  "restored=" + nowTheme + " expected=" + ThemeManager.Get(oldTheme).Id);

                win.OpenHistoryForTest();
                Pump(300);
                var hw = win.HistoryWindowForTest;
                A("6a 抽选记录以独立窗口打开", hw != null && hw.IsVisible && hw.Title == "抽选记录",
                  hw == null ? "null" : "title=" + hw.Title + " visible=" + hw.IsVisible);
                A("6b 设置窗口内不再有抽选记录入口", !win.SettingsHasNavTitleForTest(sw, "抽选记录"),
                  "navHistory=" + win.SettingsHasNavTitleForTest(sw, "抽选记录"));
                if (hw != null)
                {
                    // 不截图：记录里是真实学生姓名（隐私红线）
                    A("6a2 记录窗口内容区已构建", hw.HistoryContentBuiltForTest,
                      "items=" + hw.HistoryItemCountForTest);
                    hw.ShowStatisticsForTest();
                    Pump(250);
                    int rosterPeople = App.Core.allStudents
                        .Where(s => s != null && !string.IsNullOrWhiteSpace(s.name))
                        .Select(s => (s.classId ?? "") + "\u001f" + s.name.Trim())
                        .Distinct().Count();
                    A("6e 次数统计页展示当前名单全部人员",
                      hw.StatisticsContentBuiltForTest && hw.StatisticsRowCountForTest >= rosterPeople,
                      $"rows={hw.StatisticsRowCountForTest} roster={rosterPeople}");
                    A("6f 次数统计提供全部班级与班级筛选",
                      hw.StatisticsClassCountForTest >= (rosterPeople > 0 ? 2 : 1),
                      "classFilters=" + hw.StatisticsClassCountForTest);
                    if (hw.StatisticsClassCountForTest > 1)
                    {
                        hw.SelectStatisticsClassForTest(1);
                        Pump(120);
                        A("6g 班级筛选后仍有对应名单", hw.StatisticsRowCountForTest > 0,
                          "rows=" + hw.StatisticsRowCountForTest);
                        hw.ShowStatisticsForTest();
                        Pump(120);
                    }
                }
                hw?.Close();
                Pump(300);
                A("6c 记录窗口引用已释放", win.HistoryWindowForTest == null,
                  "historyWin=" + (win.HistoryWindowForTest == null ? "null" : "非空"));

                string statsUiTemp = Path.Combine(Path.GetTempPath(), "lucky-picker-stats-ui-" + Guid.NewGuid().ToString("N") + ".json");
                try
                {
                    var demoCore = new LuckyCore();
                    demoCore.Load(new DataFile
                    {
                        classes = new Dictionary<string, string> { ["1"] = "示例一班", ["2"] = "示例二班" },
                        students = new List<Student>
                        {
                            new() { name = "甲一", classId = "1" },
                            new() { name = "乙二", classId = "1" },
                            new() { name = "丙三", classId = "2" },
                            new() { name = "丁四", classId = "2" }
                        }
                    });
                    DrawStatisticsStore.Clear(statsUiTemp);
                    DrawStatisticsStore.Add(MainWindow.CreateDrawHistory("1", new[] { "甲一", "乙二" }, multi: true), statsUiTemp);
                    DrawStatisticsStore.Add(MainWindow.CreateDrawHistory("1", new[] { "甲一" }), statsUiTemp);
                    DrawStatisticsStore.Add(MainWindow.CreateDrawHistory("2", new[] { "甲一" }), statsUiTemp);
                    var demoHistory = new HistoryWindow(win, demoCore, statsUiTemp);
                    demoHistory.Show();
                    demoHistory.ShowStatisticsForTest();
                    Pump(350);
                    A("6h 次数统计按次数排序且跨班同名分开",
                      demoHistory.StatisticsRowCountForTest == 5 && demoHistory.StatisticsTopCountForTest == 2,
                      $"rows={demoHistory.StatisticsRowCountForTest} topCount={demoHistory.StatisticsTopCountForTest}");
                    A("截图 次数统计（虚构数据）",
                      SaveShot(demoHistory, Path.Combine(shotRoot, "draw_statistics.png")),
                      Path.Combine(shotRoot, "draw_statistics.png"));
                    demoHistory.Close();
                    Pump(180);
                }
                catch (Exception ex) { A("6h 次数统计界面", false, ex.Message); }
                finally { try { File.Delete(statsUiTemp); } catch { } }

                sw.Close();
                Pump(900);
                bool settingsGone = win.SettingsWindowForTest == null;
                A("6d 设置窗口引用已释放", settingsGone, "settingsWin=" + (settingsGone ? "null" : "非空"));
            }

            // ---------- 顶部快捷入口：打开独立名单 / 记录窗口（不再进入设置） ----------
            win.RosterBtn.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Pump(700);
            var manager = win.EditorManagerForTest;
            A("顶部「名单管理」打开独立管理窗口", manager != null && manager.IsVisible && manager.Title == "名单管理",
              manager == null ? "null" : "title=" + manager.Title + " visible=" + manager.IsVisible);
            manager?.Close();
            Pump(500);
            A("顶部「名单管理」不再进入设置窗口", win.SettingsWindowForTest == null,
              "settingsWin=" + (win.SettingsWindowForTest == null ? "null" : "非空"));

            win.HistoryBtn.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Pump(700);
            var historyWin = win.HistoryWindowForTest;
            A("顶部「抽取记录」打开独立记录窗口", historyWin != null && historyWin.IsVisible,
              historyWin == null ? "null" : "title=" + historyWin.Title);
            historyWin?.Close();
            Pump(500);
            A("顶部「抽取记录」不再进入设置窗口", win.SettingsWindowForTest == null,
              "settingsWin=" + (win.SettingsWindowForTest == null ? "null" : "非空"));

            // ---------- 10. 默认班级：仅未设置时询问一次，否则直接使用默认 ----------
            {
                var ids = win.ClassIdsForTest;
                string firstId = ids.Count > 0 ? ids[0] : "";
                string lastId = ids.Count > 1 ? ids[ids.Count - 1] : firstId;
                Info("默认班级用例：班级数=" + ids.Count + "（名单内容不输出）");

                if (ids.Count >= 2)
                {
                    // 回归：初始化下拉（程序化选中第一个班级）不得覆盖已保存的默认班级
                    AppConfig.DefaultClassId = lastId; AppConfig.Save();
                    win.SetCurrentClassForTest(firstId);
                    win.SetClassChosenForTest(false);
                    win.ReinitCoreForTest();
                    A("默认班级 1：程序化初始化下拉不覆盖已保存默认（回归）",
                      AppConfig.DefaultClassId == lastId,
                      $"保存→初始化后仍为同一班级={AppConfig.DefaultClassId == lastId}");

                    // 启动应用默认：无需询问，已处于可抽取状态
                    win.InitStartupClassForTest();
                    bool defaultApplied = win.ClassChosenForTest
                                   && win.CurrentClassIdForTest == lastId
                                   && win.ClassComboIndexForTest == ids.IndexOf(lastId)
                                   && win.ClassDefaultCheckedForTest;
                    A("默认班级 2：启动直接应用默认班级（不询问，下拉与勾选同步）", defaultApplied,
                      $"chosen={win.ClassChosenForTest} currentIsDefault={win.CurrentClassIdForTest == lastId} combo={win.ClassComboIndexForTest} checked={win.ClassDefaultCheckedForTest}");
                }
                else
                    Info("默认班级 1/2 跳过：名单只有一个班级，无法区分默认与第一班");

                // 未设置默认：保持待询问
                AppConfig.DefaultClassId = ""; AppConfig.Save();
                win.SetClassChosenForTest(false);
                win.InitStartupClassForTest();
                A("默认班级 3：未设置默认时保持待询问状态",
                  !win.ClassChosenForTest && !win.ClassDefaultCheckedForTest && string.IsNullOrEmpty(AppConfig.DefaultClassId),
                  $"chosen={win.ClassChosenForTest} checked={win.ClassDefaultCheckedForTest}");

                // 首次抽取：弹出一次询问，且选班前不抽取
                win.ResetClassPromptCountForTest();
                int drew = 0;
                bool firstDraw = win.EnsureClassForDrawForTest(() => drew++, showPrompt: true);
                Pump(220);
                A("默认班级 4：未选班时点击抽取消弹询问且不抽取",
                  !firstDraw && drew == 0 && win.ClassPromptCountForTest == 1,
                  $"draw={firstDraw} 抽取次数={drew} 询问次数={win.ClassPromptCountForTest}");

                // 询问窗已在：再次点击不重复弹窗、不抽取
                bool secondDraw = win.EnsureClassForDrawForTest(() => drew++, showPrompt: true);
                Pump(160);
                A("默认班级 5：询问期间重复点击不复弹、不抽取",
                  !secondDraw && drew == 0 && win.ClassPromptCountForTest == 1,
                  $"draw={secondDraw} 抽取次数={drew} 询问次数={win.ClassPromptCountForTest}");

                // 用户在小窗中选班（不勾默认）：本次会话记住，不再询问
                win.ApplyClassChoiceForTest(firstId, false);
                win.CloseClassMiniForTest();
                bool afterChoice = win.EnsureClassForDrawForTest(() => drew++, showPrompt: true);
                A("默认班级 6：选班后本次会话不再询问并可直接抽取",
                  afterChoice && drew == 1 && win.ClassPromptCountForTest == 1
                  && win.ClassChosenForTest && AppConfig.DefaultClassId == "",
                  $"draw={afterChoice} 抽取次数={drew} 询问次数={win.ClassPromptCountForTest} 默认仍为空={AppConfig.DefaultClassId == ""}");

                // 勾选 / 取消勾选「设为默认」
                AppConfig.DefaultClassId = firstId; AppConfig.Save();
                win.SetCurrentClassForTest(firstId);
                win.InitStartupClassForTest();
                win.SetClassDefaultCheckedForTest(false);
                A("默认班级 7：取消勾选「设为默认」清除默认（下次启动重新询问）",
                  AppConfig.DefaultClassId == "" && !win.ClassDefaultCheckedForTest,
                  "default='" + AppConfig.DefaultClassId + "'");
                win.SetClassDefaultCheckedForTest(true);
                A("默认班级 8：重新勾选写回当前班级",
                  AppConfig.DefaultClassId == firstId && win.ClassDefaultCheckedForTest,
                  "default='" + AppConfig.DefaultClassId + "' checked=" + win.ClassDefaultCheckedForTest);

                // 默认班级已被名单删除：自动清除，避免引用不存在的班级
                AppConfig.DefaultClassId = "__missing_class__"; AppConfig.Save();
                win.InitStartupClassForTest();
                A("默认班级 9：无效默认（班级已删除）自动清除并转为待询问",
                  AppConfig.DefaultClassId == "" && !win.ClassChosenForTest,
                  "default='" + AppConfig.DefaultClassId + "' chosen=" + win.ClassChosenForTest);

                // 设置页：显式的「不设默认」+ 选择班级即写入默认并切换当前班级
                AppConfig.DefaultClassId = lastId; AppConfig.Save();
                win.SetCurrentClassForTest(lastId);
                win.OpenSettingsForTest();
                var dcSw = win.SettingsWindowForTest;
                if (dcSw != null)
                {
                    A("默认班级 10：设置页含「不设默认」占位并回显已配置班级",
                      win.SettingsDefaultClassItemCountForTest(dcSw) == ids.Count + 1
                      && win.SettingsDefaultClassPlaceholderForTest(dcSw).Contains("不设默认")
                      && win.SettingsDefaultClassSelectedIndexForTest(dcSw) == ids.IndexOf(lastId) + 1,
                      $"items={win.SettingsDefaultClassItemCountForTest(dcSw)} sel={win.SettingsDefaultClassSelectedIndexForTest(dcSw)}");

                    win.SettingsSelectDefaultClassIndexForTest(dcSw, 0);
                    A("默认班级 11：设置里选「不设默认」清除默认并同步主窗",
                      AppConfig.DefaultClassId == "" && !win.ClassDefaultCheckedForTest,
                      "default='" + AppConfig.DefaultClassId + "' checked=" + win.ClassDefaultCheckedForTest);

                    win.SettingsSelectDefaultClassIndexForTest(dcSw, ids.IndexOf(firstId) + 1);
                    A("默认班级 12：设置里选择班级即写入默认并切换当前班级",
                      AppConfig.DefaultClassId == firstId && win.CurrentClassIdForTest == firstId && win.ClassDefaultCheckedForTest,
                      "default='" + AppConfig.DefaultClassId + "' currentIsFirst=" + (win.CurrentClassIdForTest == firstId) + " checked=" + win.ClassDefaultCheckedForTest);

                    dcSw.Close();
                    Pump(500);
                }
                else A("默认班级 10：设置页含「不设默认」占位并回显已配置班级", false, "设置窗口未打开");

                // 名单编辑后当前班级被删除：优先回到仍然有效的默认班级
                AppConfig.DefaultClassId = lastId; AppConfig.Save();
                win.SetCurrentClassForTest(firstId);
                win.SetClassChosenForTest(true);
                win.AfterRosterReloadForTest("__missing_class__");
                A("默认班级 13：当前班级被名单删除时回到有效默认班级",
                  win.CurrentClassIdForTest == lastId && win.ClassChosenForTest,
                  $"currentIsDefault={win.CurrentClassIdForTest == lastId} chosen={win.ClassChosenForTest}");
            }

            // ---------- 5. 按钮清晰度：模板中不再使用 Effect ----------
            bool noEffectOnBigBtn = win.BigButtonsHaveNoEffectForTest();
            A("5 大按钮不再挂 DropShadowEffect（消除位图栅格化发虚）", noEffectOnBigBtn,
              "PickBtn/MultiBtn/NumBtn Effect 均为 null");

            // ---------- 8. 开机自启动（Build 18 回归）----------
            // 8a 开启后 IsEnabled() 必须为真。
            //    早期实现把 Run 值 `"路径" /min` 直接 Trim('"',' ') 后当路径比较 ——
            //    Trim 只去首尾引号，尾部残留 `" /min` ⇒ 永远不相等 ⇒ 永远返回 false，
            //    表现为「勾选开机自启动后，重进设置页又变回未勾选」（所有设备都中）。
            bool autoWas = AutoStart.IsEnabled();
            AutoStart.SetEnabled(true);
            bool afterOn = AutoStart.IsEnabled();
            A("8a 开机自启动：开启后 IsEnabled() 为真（回归：Trim 解析导致永远 false）",
              afterOn, $"开启前={autoWas} → 开启后={afterOn}");

            // 8b 关闭后必须为假
            AutoStart.SetEnabled(false);
            bool afterOff = AutoStart.IsEnabled();
            A("8b 开机自启动：关闭后 IsEnabled() 为假", !afterOff, $"关闭后={afterOff}");

            // 8c 遗留中文值名必须被自动清理。
            //    安装器早期版本把 Run 值名写成中文「YBH幸运摇人器」，主程序用
            //    `YBHLuckyPicker` —— 两个值名并存 ⇒ 开机把程序拉起两次 ⇒
            //    两个实例互相看到对方进程、双双退出 ⇒「弹提示但程序起不来」。
            bool legacyCleaned = false;
            string legacyDetail = "无法访问 Run 键";
            try
            {
                using (var rk = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(
                    @"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (rk != null)
                    {
                        rk.SetValue("YBH幸运摇人器", "\"C:\\nonexistent\\LuckyPicker.exe\" /min");
                        bool seeded = rk.GetValue("YBH幸运摇人器") != null;
                        AutoStart.SetEnabled(true);      // 开关一次就应当顺手清掉遗留名
                        bool gone = rk.GetValue("YBH幸运摇人器") == null;
                        legacyCleaned = seeded && gone && AutoStart.IsEnabled();
                        legacyDetail = $"塞入遗留名={seeded} 清理后仍在={!gone} 规范名生效={AutoStart.IsEnabled()}";
                    }
                }
            }
            catch (Exception ex) { legacyDetail = "异常: " + ex.Message; }
            A("8c 开机自启动：遗留中文值名被自动清理（回归：两值名并存⇒开机启动两次⇒双双退出）",
              legacyCleaned, legacyDetail);

            // 还原用户原本的自启动设置
            AutoStart.SetEnabled(autoWas);
            Info("已还原开机自启动设置：" + autoWas);
        }

        static int ReadConfigInt(string key)
        {
            try
            {
                var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(AppConfig.ConfigPath));
                if (doc.RootElement.TryGetProperty(key, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.Number)
                    return v.GetInt32();
            }
            catch { }
            return -1;
        }

        static string PageName(int i) => new[] { "general", "voice", "about" }[i];

        /// <summary>把窗口当前内容渲染成 PNG（不依赖窗口在前台）。</summary>
        static bool SaveShot(Window w, string path)
        {
            try
            {
                if (w.Content is not FrameworkElement root) return false;
                root.UpdateLayout();
                double cw = root.ActualWidth + root.Margin.Left + root.Margin.Right;
                double ch = root.ActualHeight + root.Margin.Top + root.Margin.Bottom;
                if (cw <= 0 || ch <= 0) return false;
                var transform = PresentationSource.FromVisual(w)?.CompositionTarget?.TransformToDevice;
                double sx = transform?.M11 ?? 1, sy = transform?.M22 ?? 1;
                var rtb = new System.Windows.Media.Imaging.RenderTargetBitmap(
                    (int)Math.Ceiling(cw * sx), (int)Math.Ceiling(ch * sy),
                    96 * sx, 96 * sy, PixelFormats.Pbgra32);
                rtb.Render(w);
                var enc = new System.Windows.Media.Imaging.PngBitmapEncoder();
                enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(rtb));
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                using var fs = File.Create(path);
                enc.Save(fs);
                return true;
            }
            catch { return false; }
        }

        /// <summary>带衬底的截图：留出 pad 像素边距，便于观察投影等溢出边界的效果。</summary>
        static bool SaveShotPadded(Window w, string path, int pad, Color bg)
        {
            try
            {
                if (w.Content is not FrameworkElement root) return false;
                root.UpdateLayout();
                double rw = root.ActualWidth, rh = root.ActualHeight;
                if (rw <= 0 || rh <= 0) return false;
                int cw = (int)Math.Ceiling(rw) + pad * 2;
                int ch = (int)Math.Ceiling(rh) + pad * 2;

                var dv = new System.Windows.Media.DrawingVisual();
                using (var dc = dv.RenderOpen())
                {
                    dc.DrawRectangle(new SolidColorBrush(bg), null, new Rect(0, 0, cw, ch));
                    var vb = new VisualBrush(root) { Stretch = Stretch.Fill };
                    dc.DrawRectangle(vb, null, new Rect(pad, pad, rw, rh));
                }
                var rtb = new System.Windows.Media.Imaging.RenderTargetBitmap(cw, ch, 96, 96, PixelFormats.Pbgra32);
                rtb.Render(dv);
                var enc = new System.Windows.Media.Imaging.PngBitmapEncoder();
                enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(rtb));
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                using var fs = File.Create(path);
                enc.Save(fs);
                return true;
            }
            catch { return false; }
        }
    }
}