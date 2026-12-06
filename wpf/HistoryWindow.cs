// ================================================================
// HistoryWindow.cs — 独立的抽选记录与次数统计窗口
//
// 主界面顶部「抽取记录」与托盘菜单共用；设置窗口不再保留重复入口。
// ================================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using System.Windows.Media;

namespace LuckyPickerWpf
{
    public class HistoryWindow : Window
    {
        readonly LuckyCore core;
        readonly string? statisticsPath;
        ListBox? list;
        TextBlock? info;
        TabControl? tabs;
        ListView? statsList;
        ComboBox? statsClassFilter;
        TextBlock? statsInfo;
        bool syncingStatsFilter;

        internal bool HistoryContentBuiltForTest => list != null;
        internal int HistoryItemCountForTest => list?.Items.Count ?? 0;
        internal bool StatisticsContentBuiltForTest => statsList != null && statsClassFilter != null;
        internal int StatisticsRowCountForTest => statsList?.Items.Count ?? 0;
        internal int StatisticsClassCountForTest => statsClassFilter?.Items.Count ?? 0;
        internal long StatisticsTopCountForTest => statsList != null && statsList.Items.Count > 0
            ? ((DrawStatRow)statsList.Items[0]).Count : -1;

        public HistoryWindow(Window owner, LuckyCore core, string? statisticsPath = null)
        {
            this.core = core;
            this.statisticsPath = statisticsPath;
            Icon = owner.Icon;
            Title = "抽选记录";
            Width = 760; Height = 640;
            MinWidth = 620; MinHeight = 480;
            WindowStartupLocation = WindowStartupLocation.CenterOwner;
            Owner = owner;
            Background = new SolidColorBrush(ThemeManager.Current.Canvas);
            FontFamily = new FontFamily("Microsoft YaHei UI");
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            Build();
        }

        void Build()
        {
            var t = ThemeManager.Current;
            var root = new Grid { Margin = new Thickness(20) };
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            var head = new StackPanel { Margin = new Thickness(0, 0, 0, 12) };
            head.Children.Add(new TextBlock
            {
                Text = "抽选记录与次数统计", FontSize = 20, FontWeight = FontWeights.Bold,
                Foreground = new SolidColorBrush(t.Ink)
            });
            head.Children.Add(new TextBlock
            {
                Text = "记录仅展示最近 500 条；次数统计独立累计，不受记录上限影响。",
                FontSize = 12, Foreground = new SolidColorBrush(t.Sub),
                Margin = new Thickness(0, 3, 0, 0)
            });
            Grid.SetRow(head, 0);
            root.Children.Add(head);

            tabs = new TabControl
            {
                BorderBrush = new SolidColorBrush(t.Stroke),
                BorderThickness = new Thickness(1),
                Background = new SolidColorBrush(t.Surface),
                FontSize = 13
            };
            tabs.Items.Add(BuildHistoryTab());
            tabs.Items.Add(BuildStatisticsTab());
            Grid.SetRow(tabs, 1);
            root.Children.Add(tabs);

            var close = new Button
            {
                Content = "关闭", Width = 90, Height = 36, Cursor = Cursors.Hand,
                Style = (Style)FindResource("ModernBtnGhost")
            };
            close.Click += (s, e) => Close();
            close.HorizontalAlignment = HorizontalAlignment.Right;
            close.Margin = new Thickness(0, 12, 0, 0);
            Grid.SetRow(close, 2);
            root.Children.Add(close);

            Content = root;
            ReloadHistory();
            ReloadStatistics();
        }

        TabItem BuildHistoryTab()
        {
            var tab = new TabItem { Header = "抽选记录" };
            var grid = new Grid { Margin = new Thickness(14) };
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            list = new ListBox
            {
                FontSize = 12.5,
                BorderBrush = new SolidColorBrush(ThemeManager.Current.Stroke),
                BorderThickness = new Thickness(1),
                Background = new SolidColorBrush(ThemeManager.Current.Surface),
                Padding = new Thickness(6),
                UseLayoutRounding = true
            };
            list.SetValue(ScrollViewer.HorizontalScrollBarVisibilityProperty, ScrollBarVisibility.Disabled);
            Grid.SetRow(list, 0);
            grid.Children.Add(list);

            info = new TextBlock
            {
                FontSize = 11.5, Foreground = new SolidColorBrush(ThemeManager.Current.Sub),
                Margin = new Thickness(0, 8, 0, 10)
            };
            Grid.SetRow(info, 1);
            grid.Children.Add(info);

            var btns = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            var ghost = (Style)FindResource("ModernBtnGhost");
            var btnReload = new Button { Content = "刷新记录", Width = 96, Height = 36, Margin = new Thickness(0, 0, 10, 0), Cursor = Cursors.Hand, Style = ghost };
            var btnClear = new Button { Content = "清空记录", Width = 110, Height = 36, Cursor = Cursors.Hand, Style = ghost };
            btnReload.Click += (s, e) => { ReloadHistory(); if (info != null) info.Text = "记录已刷新"; };
            btnClear.Click += (s, e) =>
            {
                HistoryStore.Clear();
                ReloadHistory();
                if (info != null) info.Text = HistoryStore.LastError == null
                    ? "✓ 已清空抽选记录（次数统计保留）"
                    : "清空失败：" + HistoryStore.LastError;
            };
            btns.Children.Add(btnReload);
            btns.Children.Add(btnClear);
            Grid.SetRow(btns, 2);
            grid.Children.Add(btns);

            tab.Content = grid;
            return tab;
        }

        TabItem BuildStatisticsTab()
        {
            var tab = new TabItem { Header = "次数统计" };
            var grid = new Grid { Margin = new Thickness(14) };
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            var note = new TextBlock
            {
                Text = "按「班级 + 姓名」累计；连抽时每人计 1 次。统计从启用本功能后开始，重置候选池不会清零。",
                FontSize = 11.5, Foreground = new SolidColorBrush(ThemeManager.Current.Sub),
                TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12)
            };
            Grid.SetRow(note, 0);
            grid.Children.Add(note);

            var filterRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 10) };
            filterRow.Children.Add(new TextBlock
            {
                Text = "班级", FontSize = 12.5, VerticalAlignment = VerticalAlignment.Center,
                Foreground = new SolidColorBrush(ThemeManager.Current.InkSoft), Margin = new Thickness(0, 0, 10, 0)
            });
            statsClassFilter = new ComboBox { MinWidth = 190, Style = (Style)FindResource("ModernCombo") };
            statsClassFilter.SelectionChanged += (s, e) => { if (!syncingStatsFilter) ReloadStatistics(rebuildFilter: false); };
            filterRow.Children.Add(statsClassFilter);
            Grid.SetRow(filterRow, 1);
            grid.Children.Add(filterRow);

            var view = new GridView();
            view.Columns.Add(new GridViewColumn { Header = "姓名", DisplayMemberBinding = new Binding("Name"), Width = 210 });
            view.Columns.Add(new GridViewColumn { Header = "班级", DisplayMemberBinding = new Binding("ClassName"), Width = 150 });
            view.Columns.Add(new GridViewColumn { Header = "抽取次数", DisplayMemberBinding = new Binding("Count"), Width = 100 });
            view.Columns.Add(new GridViewColumn { Header = "最近抽取", DisplayMemberBinding = new Binding("LastTime"), Width = 170 });
            statsList = new ListView
            {
                View = view,
                FontSize = 12.5,
                BorderBrush = new SolidColorBrush(ThemeManager.Current.Stroke),
                BorderThickness = new Thickness(1),
                Background = new SolidColorBrush(ThemeManager.Current.Surface),
                Foreground = new SolidColorBrush(ThemeManager.Current.Ink),
                SelectionMode = SelectionMode.Single,
                UseLayoutRounding = true
            };
            Grid.SetRow(statsList, 2);
            grid.Children.Add(statsList);

            statsInfo = new TextBlock
            {
                FontSize = 11.5, Foreground = new SolidColorBrush(ThemeManager.Current.Sub),
                Margin = new Thickness(0, 8, 0, 10), TextWrapping = TextWrapping.Wrap
            };
            Grid.SetRow(statsInfo, 3);
            grid.Children.Add(statsInfo);

            var btns = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            var ghost = (Style)FindResource("ModernBtnGhost");
            var btnReload = new Button { Content = "刷新", Width = 90, Height = 36, Margin = new Thickness(0, 0, 10, 0), Cursor = Cursors.Hand, Style = ghost };
            var btnExport = new Button { Content = "导出 CSV", Width = 110, Height = 36, Margin = new Thickness(0, 0, 10, 0), Cursor = Cursors.Hand, Style = ghost };
            var btnClear = new Button { Content = "重置统计", Width = 110, Height = 36, Cursor = Cursors.Hand, Style = ghost };
            btnReload.Click += (s, e) => ReloadStatistics();
            btnExport.Click += (s, e) => ExportStatistics();
            btnClear.Click += (s, e) => ClearStatistics();
            btns.Children.Add(btnReload);
            btns.Children.Add(btnExport);
            btns.Children.Add(btnClear);
            Grid.SetRow(btns, 4);
            grid.Children.Add(btns);

            tab.Content = grid;
            return tab;
        }

        internal void ReloadHistory()
        {
            if (list == null) return;
            var items = HistoryStore.Load().Select(h => h.time + "  " + h.text).ToList();
            list.ItemsSource = items.Count == 0 ? new List<string> { "（暂无记录）" } : items;
            if (info != null)
                info.Text = HistoryStore.LastError != null
                    ? "记录读取失败：" + HistoryStore.LastError
                    : items.Count == 0 ? "共 0 条记录" : "共 " + items.Count + " 条记录（仅展示最近 500 条）";
        }

        void ReloadStatistics(bool rebuildFilter = true)
        {
            if (statsList == null || statsClassFilter == null || statsInfo == null) return;
            var stats = DrawStatisticsStore.Load(statisticsPath);
            if (rebuildFilter) RebuildClassFilter(stats);
            string classId = (statsClassFilter.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
            var rows = BuildRows(stats, classId);
            statsList.ItemsSource = rows;

            if (DrawStatisticsStore.LastError != null)
            {
                statsInfo.Text = "统计读取失败：" + DrawStatisticsStore.LastError + "（原文件未覆盖）";
                return;
            }
            long total = rows.Sum(x => x.Count);
            int drawn = rows.Count(x => x.Count > 0);
            statsInfo.Text = $"当前显示 {rows.Count} 人 · 累计 {total} 人次 · 有抽取记录 {drawn} 人";
        }

        void RebuildClassFilter(List<DrawStatEntry> stats)
        {
            string selected = (statsClassFilter?.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
            var ids = new HashSet<string>(core.classIds, StringComparer.Ordinal);
            foreach (var stat in stats)
                if (stat != null && !string.IsNullOrEmpty(stat.classId)) ids.Add(stat.classId);

            syncingStatsFilter = true;
            try
            {
                statsClassFilter!.Items.Clear();
                statsClassFilter.Items.Add(new ComboBoxItem { Content = "全部班级", Tag = "" });
                foreach (string id in ids.OrderBy(x => x, StringComparer.Ordinal))
                    statsClassFilter.Items.Add(new ComboBoxItem
                    {
                        Content = string.IsNullOrEmpty(id) ? "未分班" : core.ClassName(id),
                        Tag = id
                    });
                int index = 0;
                for (int i = 0; i < statsClassFilter.Items.Count; i++)
                    if (string.Equals((statsClassFilter.Items[i] as ComboBoxItem)?.Tag as string ?? "", selected, StringComparison.Ordinal))
                    { index = i; break; }
                statsClassFilter.SelectedIndex = index;
            }
            finally { syncingStatsFilter = false; }
        }

        List<DrawStatRow> BuildRows(List<DrawStatEntry> stats, string classFilter)
        {
            var merged = new Dictionary<string, DrawStatEntry>(StringComparer.Ordinal);
            var rosterKeys = new HashSet<string>(StringComparer.Ordinal);

            foreach (var student in core.allStudents)
            {
                if (student == null || string.IsNullOrWhiteSpace(student.name)) continue;
                string name = student.name.Trim();
                string key = StatKey(student.classId, name);
                if (!rosterKeys.Add(key)) continue;
                merged[key] = new DrawStatEntry { classId = student.classId ?? "", name = name };
            }
            foreach (var stat in stats)
            {
                if (stat == null || string.IsNullOrWhiteSpace(stat.name)) continue;
                string key = StatKey(stat.classId, stat.name);
                if (!merged.TryGetValue(key, out var row))
                {
                    row = new DrawStatEntry { classId = stat.classId ?? "", name = stat.name.Trim() };
                    merged[key] = row;
                }
                row.count += Math.Max(0, stat.count);
                if (string.CompareOrdinal(stat.lastTime ?? "", row.lastTime ?? "") > 0) row.lastTime = stat.lastTime ?? "";
            }

            return merged.Values
                .Where(x => classFilter.Length == 0 || string.Equals(x.classId ?? "", classFilter, StringComparison.Ordinal))
                .Select(x => new DrawStatRow
                {
                    ClassId = x.classId ?? "",
                    ClassName = string.IsNullOrEmpty(x.classId) ? "未分班" : core.ClassName(x.classId),
                    Name = x.name,
                    Count = x.count,
                    LastTime = string.IsNullOrEmpty(x.lastTime) ? "—" : x.lastTime
                })
                .OrderByDescending(x => x.Count)
                .ThenBy(x => x.ClassId, StringComparer.Ordinal)
                .ThenBy(x => x.Name, StringComparer.Ordinal)
                .ToList();
        }

        static string StatKey(string? classId, string name) => (classId ?? "") + "\u001f" + name;

        void ExportStatistics()
        {
            if (statsList == null || statsInfo == null) return;
            var dlg = new Microsoft.Win32.SaveFileDialog
            {
                Filter = "CSV 文件 (*.csv)|*.csv",
                FileName = "LuckyPicker-抽取次数-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".csv"
            };
            if (dlg.ShowDialog(this) != true) return;
            try
            {
                var lines = new List<string> { "姓名,班级,抽取次数,最近抽取时间" };
                foreach (DrawStatRow row in statsList.Items)
                    lines.Add(string.Join(",", CsvCell(row.Name), CsvCell(row.ClassName), row.Count.ToString(System.Globalization.CultureInfo.InvariantCulture), CsvCell(row.LastTime)));
                File.WriteAllLines(dlg.FileName, lines, new UTF8Encoding(true));
                statsInfo.Text = "✓ 已导出当前筛选结果：" + dlg.FileName;
            }
            catch (Exception ex)
            {
                statsInfo.Text = "导出失败：" + ex.Message;
            }
        }

        static string CsvCell(string value)
        {
            string text = value ?? "";
            if (text.Length > 0 && (text[0] == '=' || text[0] == '+' || text[0] == '-' || text[0] == '@' || text[0] == '\t'))
                text = "'" + text;
            return "\"" + text.Replace("\"", "\"\"") + "\"";
        }

        void ClearStatistics()
        {
            if (statsInfo == null) return;
            var answer = MessageBox.Show(this,
                "确定清空所有班级的抽取次数吗？\n\n抽选记录不会删除，重置后无法恢复。",
                "重置次数统计", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (answer != MessageBoxResult.Yes) return;
            DrawStatisticsStore.Clear(statisticsPath);
            ReloadStatistics();
            if (DrawStatisticsStore.LastError == null) statsInfo.Text = "✓ 已重置全部抽取次数";
        }

        internal void ShowStatisticsForTest()
        {
            if (tabs != null) tabs.SelectedIndex = 1;
            ReloadStatistics();
        }

        internal void SelectStatisticsClassForTest(int index)
        {
            if (statsClassFilter == null || index < 0 || index >= statsClassFilter.Items.Count) return;
            statsClassFilter.SelectedIndex = index;
        }

        public sealed class DrawStatRow
        {
            public string ClassId { get; set; } = "";
            public string ClassName { get; set; } = "";
            public string Name { get; set; } = "";
            public long Count { get; set; }
            public string LastTime { get; set; } = "";
        }
    }
}
