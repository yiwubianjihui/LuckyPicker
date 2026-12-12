// ================================================================
// Core.cs — 抽取核心逻辑（WinUI 版复用，无 UI 依赖）
//
//   · Student / DataFile     名单数据结构
//   · LuckyCore              候选池 / 抽取 / 屏蔽 / 不重复模式
//   · HistoryStore           抽选记录持久化（%LOCALAPPDATA%\LuckyPicker）
// ================================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;

namespace LuckyPickerWpf
{
    public class Student
    {
        public string name { get; set; } = "";
        public string classId { get; set; } = "";
        public string gender { get; set; } = "";   // "" | male | female
        public bool blocked { get; set; } = false; // 屏蔽（临时）
        public string reading { get; set; } = "";  // 朗读覆盖（同音字），空则按 name 朗读
    }

    public class DataFile
    {
        public Dictionary<string, string> classes { get; set; } = new();
        public List<Student> students { get; set; } = new();
    }

    public static class JsonStorage
    {
        public static void WriteAtomic(string path, string json)
        {
            string? dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                using (var writer = new StreamWriter(stream, new System.Text.UTF8Encoding(false)))
                {
                    writer.Write(json);
                    writer.Flush();
                    stream.Flush(true);
                }
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
        }
    }

    public class LuckyCore
    {
        public List<Student> allStudents = new();
        public Dictionary<string, string> classNames = new();
        public List<string> classIds = new();
        public string currentClassId = "";
        public string genderFilter = "all";     // all | male | female
        public bool noRepeat = true;
        public HashSet<(string ClassId, string Name)> blockedStudents = new();
        public List<Student> remainPool = new();
        public Student? lastPicked;
        public List<Student> lastMulti = new();

        Random rnd = new();

        public static string DataDir() => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LuckyPicker");

        static string LocalRosterPath => Path.Combine(DataDir(), "students.json");
        static string InternalRosterPath => Path.Combine(DataDir(), "students.internal.json");
        public static bool UsesInternalRoster => File.Exists(InternalRosterPath);
        public static string DataPath() => UsesInternalRoster ? InternalRosterPath : LocalRosterPath;

        public static DataFile LoadDataFile() => LoadDataFile(out _);

        public static DataFile LoadDataFile(out string? error)
        {
            error = null;
            string writePath = DataPath();
            string path = writePath;
            if (!File.Exists(path))
            {
                string legacyPath = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.CommonApplicationData), "LuckyPicker", "students.json");
                string portablePath = Path.Combine(AppContext.BaseDirectory, "students.json");
                path = File.Exists(legacyPath) ? legacyPath : portablePath;
                if (!File.Exists(path)) path = Path.Combine(AppContext.BaseDirectory, "students.demo.json");
            }
            if (!File.Exists(path)) return new DataFile();
            try
            {
                string json = File.ReadAllText(path);
                var data = JsonSerializer.Deserialize<DataFile>(json) ?? throw new JsonException("名单文件内容为空。");
                if (path != writePath)
                {
                    try { JsonStorage.WriteAtomic(writePath, json); }
                    catch (Exception ex) { App.Log("ROSTER-COPY-EX: " + ex); }
                }
                return data;
            }
            catch (Exception ex)
            {
                error = "名单读取失败：" + ex.Message + "\n原文件未删除；请通过名单管理重新导入或恢复备份。";
                App.Log("ROSTER-LOAD-EX: " + ex);
                try
                {
                    Directory.CreateDirectory(DataDir());
                    string backup = Path.Combine(DataDir(), Path.GetFileNameWithoutExtension(path) +
                        ".corrupt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".json");
                    File.Copy(path, backup, false);
                }
                catch (Exception backupEx) { App.Log("ROSTER-BACKUP-EX: " + backupEx); }
                return new DataFile();
            }
        }

        public static void SaveDataFile(DataFile data)
        {
            JsonStorage.WriteAtomic(DataPath(), JsonSerializer.Serialize(data, new JsonSerializerOptions { WriteIndented = true }));
        }

        public static string NormalizeGender(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return "";
            string gender = value.Trim();
            if (gender == "男" || string.Equals(gender, "male", StringComparison.OrdinalIgnoreCase)) return "male";
            if (gender == "女" || string.Equals(gender, "female", StringComparison.OrdinalIgnoreCase)) return "female";
            return "";
        }

        public void Load(DataFile data)
        {
            allStudents = data.students ?? new List<Student>();
            foreach (var student in allStudents) student.gender = NormalizeGender(student.gender);
            classNames = data.classes ?? new Dictionary<string, string>();
            classIds = BuildClassIds();
            if (classIds.Count == 0) classIds.Add("1");
            if (!classIds.Contains(currentClassId)) currentClassId = classIds[0];
            ResetPool();
        }

        public void Reload()
        {
            Load(LoadDataFile());
        }

        List<string> BuildClassIds()
        {
            var set = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var s in allStudents)
                if (!string.IsNullOrEmpty(s.classId)) set.Add(s.classId);
            foreach (var k in classNames.Keys) set.Add(k);
            return set.ToList();
        }

        public string ClassName(string id)
        {
            return classNames != null && classNames.ContainsKey(id) ? classNames[id] : id + "班";
        }

        public bool HasStudentsInClass(string id) => allStudents.Any(s => s.classId == id);

        public void SetClass(string id)
        {
            if (classIds.Contains(id)) currentClassId = id;
            ResetPool();
        }

        public void SetGender(string g)
        {
            genderFilter = g;
            ResetPool();
        }

        public List<Student> GetCandidates()
        {
            var list = allStudents
                .Where(s => s.classId == currentClassId)
                .Where(s => !s.blocked)
                .Where(s => !blockedStudents.Contains((s.classId, s.name)))
                .Where(s => genderFilter == "all" ||
                            (genderFilter == "male" && s.gender == "male") ||
                            (genderFilter == "female" && s.gender == "female"))
                .ToList();
            return list;
        }

        List<Student> ShuffledCandidates()
        {
            var pool = GetCandidates();
            for (int i = pool.Count - 1; i > 0; i--)
            {
                int j = rnd.Next(i + 1);
                (pool[i], pool[j]) = (pool[j], pool[i]);
            }
            return pool;
        }

        public void ResetPool()
        {
            remainPool = ShuffledCandidates();
            lastPicked = null;
            lastMulti = new List<Student>();
        }

        public void ResetPoolKeepLast()
        {
            remainPool = ShuffledCandidates();
        }

        // 抽一人：返回 null 表示无可抽取（候选为空）
        public Student? PickOne()
        {
            var cands = GetCandidates();
            if (cands.Count == 0)
            {
                lastPicked = null;
                lastMulti = new List<Student>();
                return null;
            }
            Student? picked;
            if (noRepeat)
            {
                if (remainPool.Count == 0) remainPool = ShuffledCandidates();
                int idx = rnd.Next(remainPool.Count);
                picked = remainPool[idx];
                remainPool.RemoveAt(idx);
            }
            else
            {
                picked = cands[rnd.Next(cands.Count)];
            }
            lastPicked = picked;
            lastMulti = new List<Student>();
            return picked;
        }

        public List<Student> PickMulti(int n)
        {
            var result = new List<Student>();
            var cands = GetCandidates();
            if (cands.Count == 0) return result;
            if (noRepeat)
            {
                var pool = remainPool.Count > 0 ? remainPool : ShuffledCandidates();
                for (int i = pool.Count - 1; i > 0; i--)
                {
                    int j = rnd.Next(i + 1);
                    (pool[i], pool[j]) = (pool[j], pool[i]);
                }
                var picked = pool.Take(Math.Min(n, pool.Count)).ToList();
                foreach (var p in picked) { result.Add(p); pool.Remove(p); }
                remainPool = pool;
            }
            else
            {
                for (int i = 0; i < n; i++) result.Add(cands[rnd.Next(cands.Count)]);
            }
            lastMulti = result;
            lastPicked = null;
            return result;
        }

        public bool AddBlock(string name)
        {
            return allStudents.Any(s => s.classId == currentClassId && s.name == name)
                && blockedStudents.Add((currentClassId, name));
        }

        public void RemoveBlock(string classId, string name) => blockedStudents.Remove((classId, name));
    }

    // ---------------- 抽选记录持久化 ----------------
    public static class HistoryStore
    {
        public static string Dir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LuckyPicker");
            }
        }

        public static string Path_ => Path.Combine(Dir, "history.json");

        public static string? LastError { get; private set; }

        public static List<HistoryEntry> Load()
        {
            LastError = null;
            try
            {
                if (!File.Exists(Path_)) return new List<HistoryEntry>();
                return JsonSerializer.Deserialize<List<HistoryEntry>>(File.ReadAllText(Path_)) ?? new List<HistoryEntry>();
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                App.Log("HISTORY-LOAD-EX: " + ex);
                return new List<HistoryEntry>();
            }
        }

        public static bool Add(HistoryEntry entry)
        {
            var list = Load();
            if (LastError != null) return false;
            try
            {
                list.Insert(0, entry);
                if (list.Count > 500) list = list.Take(500).ToList();
                JsonStorage.WriteAtomic(Path_, JsonSerializer.Serialize(list));
                return true;
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                App.Log("HISTORY-SAVE-EX: " + ex);
                return false;
            }
        }

        public static void Clear()
        {
            try { if (File.Exists(Path_)) File.Delete(Path_); LastError = null; }
            catch (Exception ex) { LastError = ex.Message; App.Log("HISTORY-CLEAR-EX: " + ex); }
        }
    }

    public class HistoryEntry
    {
        public string time { get; set; } = "";
        public string text { get; set; } = "";
        public string classId { get; set; } = "";
        public List<string> names { get; set; } = new();
    }

    public class DrawStatEntry
    {
        public string classId { get; set; } = "";
        public string name { get; set; } = "";
        public long count { get; set; }
        public string lastTime { get; set; } = "";
    }

    public static class DrawStatisticsStore
    {
        static readonly object Sync = new();

        public static string Path_ => Path.Combine(HistoryStore.Dir, "draw-statistics.json");
        public static string? LastError { get; private set; }

        static string ResolvePath(string? path) => string.IsNullOrEmpty(path) ? Path_ : path;

        public static List<DrawStatEntry> Load(string? path = null)
        {
            lock (Sync)
            {
                LastError = null;
                string file = ResolvePath(path);
                try
                {
                    if (!File.Exists(file)) return new List<DrawStatEntry>();
                    return (JsonSerializer.Deserialize<List<DrawStatEntry>>(File.ReadAllText(file)) ?? new List<DrawStatEntry>())
                        .Where(x => x != null).ToList();
                }
                catch (Exception ex)
                {
                    LastError = ex.Message;
                    App.Log("DRAW-STATS-LOAD-EX: " + ex);
                    return new List<DrawStatEntry>();
                }
            }
        }

        public static bool Add(HistoryEntry entry, string? path = null)
        {
            if (entry.names == null || entry.names.Count == 0) return true;
            lock (Sync)
            {
                var list = Load(path);
                if (LastError != null) return false;
                try
                {
                    foreach (string rawName in entry.names)
                    {
                        string name = (rawName ?? "").Trim();
                        if (name.Length == 0) continue;
                        string classId = entry.classId ?? "";
                        var stat = list.FirstOrDefault(x =>
                            string.Equals(x.classId ?? "", classId, StringComparison.Ordinal)
                            && string.Equals(x.name ?? "", name, StringComparison.Ordinal));
                        if (stat == null)
                        {
                            stat = new DrawStatEntry { classId = classId, name = name };
                            list.Add(stat);
                        }
                        stat.count++;
                        stat.lastTime = entry.time ?? "";
                    }
                    JsonStorage.WriteAtomic(ResolvePath(path), JsonSerializer.Serialize(list, new JsonSerializerOptions { WriteIndented = true }));
                    return true;
                }
                catch (Exception ex)
                {
                    LastError = ex.Message;
                    App.Log("DRAW-STATS-SAVE-EX: " + ex);
                    return false;
                }
            }
        }

        public static void Clear(string? path = null)
        {
            lock (Sync)
            {
                LastError = null;
                try
                {
                    string file = ResolvePath(path);
                    if (File.Exists(file)) File.Delete(file);
                }
                catch (Exception ex)
                {
                    LastError = ex.Message;
                    App.Log("DRAW-STATS-CLEAR-EX: " + ex);
                }
            }
        }
    }
}
