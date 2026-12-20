using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading.Tasks;
using BepInEx;
#if IL2CPP
using BepInEx.Unity.IL2CPP;
using Il2CppInterop.Runtime;
using Il2CppInterop.Runtime.InteropTypes;
#endif
using UnityEngine;
using UnityObject = UnityEngine.Object;

namespace Nola.GameUnity
{
    [BepInPlugin("app.nolatranslator.game", "Nola Game Translation", "1.1.0")]
#if IL2CPP
    public sealed class TranslationPlugin : BasePlugin
    {
        public override void Load()
        {
            AddComponent<TranslationBehaviour>();
        }
    }

    public sealed class TranslationBehaviour : MonoBehaviour
    {
        public TranslationBehaviour(IntPtr pointer) : base(pointer) { }
#else
    public sealed class TranslationPlugin : BaseUnityPlugin
    {
#endif
        private TranslationClient client;

        private void Awake()
        {
            client = new TranslationClient(Paths.GameRootPath);
        }

        private void Update()
        {
            if (client != null) client.Tick(Time.realtimeSinceStartup);
        }

        private void LateUpdate()
        {
            if (client != null) client.RefreshDynamicLabels();
        }

        private void OnDestroy()
        {
            if (client != null) client.Detach();
        }
    }

    [DataContract]
    internal sealed class Message
    {
        [DataMember(EmitDefaultValue = false)] public int protocol;
        [DataMember(EmitDefaultValue = false)] public int epoch;
        [DataMember(EmitDefaultValue = false)] public string mode;
        [DataMember(EmitDefaultValue = false)] public string connection;
        [DataMember(EmitDefaultValue = false)] public string component;
        [DataMember(EmitDefaultValue = false)] public int revision;
        [DataMember(EmitDefaultValue = false)] public string text;
        [DataMember(EmitDefaultValue = false)] public string receipt;
        [DataMember(EmitDefaultValue = false)] public string baseUrl;
        [DataMember(EmitDefaultValue = false)] public bool ugui;
        [DataMember(EmitDefaultValue = false)] public bool textMeshPro;
        [DataMember(EmitDefaultValue = false)] public int maxCharacters;
    }

    internal sealed class TextComponent
    {
        public UnityObject Object;
        public object Accessor;
        public PropertyInfo Property;
        public string Original;
        public string Applied;
        public int Revision;
        public int RequestedEpoch = -1;
        public float ChangedAt;
        public PropertyInfo FontProperty;
        public object OriginalFont;
        public object AppliedFont;

        public string Read()
        {
            return Object ? Property.GetValue(Accessor ?? Object, null) as string : null;
        }

        public bool Restore()
        {
            if (!Object) return true;
            try
            {
                if (Applied != null && Read() == Applied)
                {
                    Property.SetValue(Accessor ?? Object, Original, null);
                    if (Read() != Original) return false;
                }
                RestoreFont();
                Applied = null;
                return true;
            }
            catch { return false; }
        }

        public void RestoreFont()
        {
            if (AppliedFont == null) return;
            object component = Accessor ?? Object;
            if (Equals(FontProperty.GetValue(component, null), AppliedFont)) FontProperty.SetValue(component, OriginalFont, null);
            OriginalFont = null;
            AppliedFont = null;
        }
    }

    // Some Unity players omit System.Runtime.Serialization. The offline wire format only uses
    // pairs of JSON strings, and one JSON string per line in the capture log.
    internal static class OfflineJson
    {
        private static bool Take(TextReader input, char expected)
        {
            while (input.Peek() >= 0 && Char.IsWhiteSpace((char)input.Peek())) input.Read();
            if (input.Peek() != expected) return false;
            input.Read();
            return true;
        }

        public static string ReadString(TextReader input)
        {
            if (!Take(input, '"')) throw new FormatException();
            var result = new StringBuilder();
            for (int c = input.Read(); c >= 32; c = input.Read())
            {
                if (c == '"') return result.ToString();
                if (c == '\\')
                {
                    c = input.Read();
                    if (c == 'u')
                    {
                        var digits = new char[4];
                        if (input.ReadBlock(digits, 0, 4) != 4) throw new FormatException();
                        c = UInt16.Parse(new string(digits), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);
                    }
                    else
                    {
                        int index = "\"\\/bfnrt".IndexOf((char)c);
                        if (index < 0) throw new FormatException();
                        c = "\"\\/\b\f\n\r\t"[index];
                    }
                }
                result.Append((char)c);
            }
            throw new FormatException();
        }

        public static void Load(TextReader input, Dictionary<string, string> table)
        {
            if (!Take(input, '[')) throw new FormatException();
            if (!Take(input, ']'))
            {
                do
                {
                    if (!Take(input, '[')) throw new FormatException();
                    string key = ReadString(input);
                    if (!Take(input, ',')) throw new FormatException();
                    string value = ReadString(input);
                    if (!Take(input, ']')) throw new FormatException();
                    if (!String.IsNullOrWhiteSpace(key) && !String.IsNullOrWhiteSpace(value)) table[key] = value;
                } while (Take(input, ','));
                if (!Take(input, ']')) throw new FormatException();
            }
            while (input.Peek() >= 0) if (!Char.IsWhiteSpace((char)input.Read())) throw new FormatException();
        }

        public static void WriteLine(TextWriter output, string text)
        {
            output.Write('"');
            foreach (char c in text)
            {
                if (c == '\\' || c == '"') output.Write('\\');
                if (c < 32 || Char.IsSurrogate(c) || c == '\u2028' || c == '\u2029')
                    output.Write("\\u" + ((int)c).ToString("x4", CultureInfo.InvariantCulture));
                else output.Write(c);
            }
            output.WriteLine('"');
        }
    }

    internal sealed class TranslationClient
    {
        private sealed class Pending
        {
            public TextComponent Target;
            public Task<Message> Response;
            public int Epoch;
            public int Revision;
        }

        private readonly string configPath;
        private readonly Dictionary<string, string> offline;
        private static readonly char[] LabelMarkers = " \t\r\n<>-=←→▶◀".ToCharArray();
        private readonly HashSet<string> captured = new HashSet<string>();
        private readonly HashSet<TextComponent> dynamicLabels = new HashSet<TextComponent>();
        private readonly List<string> missing = new List<string>();
        private readonly string missingPath;
        private readonly Type[] offlineTypes;
        private readonly Type[] inputTypes;
#if !IL2CPP
        private readonly Type documentType;
        private readonly Type elementType;
        private bool reportedDocumentError;
        private Dictionary<object, TextComponent> elements = new Dictionary<object, TextComponent>();
#endif
        private bool reportedApplication;
        private float nextWrite;
        private readonly Dictionary<int, TextComponent> texts = new Dictionary<int, TextComponent>();
        private readonly List<Pending> pending = new List<Pending>();
        private Message config;
        private string connection;
        private string mode = "stopped";
        private int epoch = -1;
        private int revision;
        private int appliedEpoch = -1;
        private bool originalRunInBackground;
        private float nextConfig;
        private float nextControl;
        private float nextScan;
        private Task<Message> heartbeat;
        private Task<Message> modeAcknowledgement;
        private int acknowledgementEpoch;
        private Type uguiType;
        private Type tmpType;
        private readonly Dictionary<string, object> fallbackFonts = new Dictionary<string, object>();
        private readonly bool batchMode = Array.IndexOf(Environment.GetCommandLineArgs(), "-batchmode") >= 0;

        public TranslationClient(string gameDirectory)
        {
            configPath = Path.Combine(gameDirectory, ".nola-unity", "session.json");
            string catalog = Path.Combine(gameDirectory, "nola-unity.json");
            if (!File.Exists(catalog)) return;
            offline = new Dictionary<string, string>();
            missingPath = Path.Combine(gameDirectory, "nola-unity-missing.jsonl");
            offlineTypes = new[] {
                FindType("UnityEngine.UI.Text", "UnityEngine.UI"),
                FindType("TMPro.TMP_Text", "Unity.TextMeshPro"),
                FindType("UnityEngine.TextMesh", "UnityEngine.TextRenderingModule"),
                FindType("UILabel", "Assembly-CSharp")
            };
            inputTypes = new[] {
                FindType("UnityEngine.UI.InputField", "UnityEngine.UI"),
                FindType("TMPro.TMP_InputField", "Unity.TextMeshPro"),
                FindType("UIInput", "Assembly-CSharp")
            };
#if !IL2CPP
            documentType = FindType("UnityEngine.UIElements.UIDocument", "UnityEngine.UIElementsModule");
            elementType = FindType("UnityEngine.UIElements.TextElement", "UnityEngine.UIElementsModule");
#endif
            try
            {
                using (var input = File.OpenText(catalog)) OfflineJson.Load(input, offline);
                captured.UnionWith(offline.Values);
                if (File.Exists(missingPath))
                {
                    foreach (string line in File.ReadLines(missingPath))
                    {
                        try { captured.Add(OfflineJson.ReadString(new StringReader(line))); }
                        catch (FormatException) { }
                    }
                }
                Debug.Log("Nola loaded offline translations: " + offline.Count);
            }
            catch (Exception error)
            {
                offline.Clear();
                Debug.LogWarning("Nola offline catalog: " + error.Message);
            }
        }

        public void Tick(float now)
        {
            if (offline != null)
            {
                if (now < nextScan) return;
                nextScan = now + 0.15f;
                foreach (Type type in offlineTypes) Scan(type, now);
#if !IL2CPP
                if (documentType != null && elementType != null) ScanDocuments(now);
#endif
                RemoveExpired();
                if (now >= nextWrite) FlushMissing(now);
                return;
            }
            if (now >= nextConfig)
            {
                nextConfig = now + 1;
                RefreshConfig();
            }
            if (config == null) return;
            if (heartbeat != null && heartbeat.IsCompleted)
            {
                Message control = heartbeat.Result;
                heartbeat = null;
                if (control == null) Detach();
                else ApplyControl(control);
            }
            if (config == null) return;
            if (modeAcknowledgement != null && modeAcknowledgement.IsCompleted)
            {
                if (modeAcknowledgement.Result != null) appliedEpoch = acknowledgementEpoch;
                modeAcknowledgement = null;
            }
            if (heartbeat == null && now >= nextControl)
            {
                nextControl = now + 0.6f;
                heartbeat = connection == null
                    ? Send("/hello", new Message { protocol = 1 })
                    : Send("/control", null);
            }
            ConsumeResults();
            if (connection == null || mode != "running" || now < nextScan) return;
            nextScan = now + 0.22f;
            if (config.ugui) Scan(uguiType ?? (uguiType = FindType("UnityEngine.UI.Text", "UnityEngine.UI")), now);
            if (config.textMeshPro) Scan(tmpType ?? (tmpType = FindType("TMPro.TMP_Text", "Unity.TextMeshPro")), now);
            RemoveExpired();
        }

        private void RemoveExpired()
        {
            var expired = new List<int>();
            foreach (var entry in texts) if (!entry.Value.Object) expired.Add(entry.Key);
            foreach (int id in expired) texts.Remove(id);
            dynamicLabels.RemoveWhere(label => !label.Object || label.Applied == null);
        }

        private void FlushMissing(float now)
        {
            if (missing.Count == 0) return;
            try
            {
                if (File.Exists(missingPath) && (File.GetAttributes(missingPath) & FileAttributes.ReparsePoint) != 0)
                    throw new IOException("Linked output file");
                using (var output = File.AppendText(missingPath))
                    foreach (string line in missing) OfflineJson.WriteLine(output, line);
                missing.Clear();
            }
            catch (Exception error)
            {
                if (nextWrite == 0) Debug.LogWarning("Nola offline capture: " + error.Message);
                nextWrite = now + 5;
            }
        }

#if !IL2CPP
        // UI Toolkit labels belong to a visual tree, not the GameObject hierarchy.
        private void ScanDocuments(float now)
        {
            var next = new Dictionary<object, TextComponent>();
            foreach (UnityObject document in UnityObject.FindObjectsOfType(documentType))
            {
                try
                {
                    object root = documentType.GetProperty("rootVisualElement").GetValue(document, null);
                    if (root == null) continue;
                    var stack = new Stack<object>();
                    stack.Push(root);
                    while (stack.Count != 0)
                    {
                        object element = stack.Pop();
                        Type type = element.GetType();
                        if (type.Name.Contains("Field") || type.Name.Contains("Input")) continue;
                        int count = (int)type.GetProperty("childCount").GetValue(element, null);
                        MethodInfo child = type.GetMethod("ElementAt", new[] { typeof(int) });
                        for (int i = count - 1; i >= 0; i--) stack.Push(child.Invoke(element, new object[] { i }));
                        if (!elementType.IsInstanceOfType(element)) continue;
                        TextComponent target;
                        if (!elements.TryGetValue(element, out target))
                            target = new TextComponent { Object = document, Accessor = element, Property = elementType.GetProperty("text") };
                        next[element] = target;
                        Observe(target, now);
                    }
                }
                catch (Exception error)
                {
                    if (!reportedDocumentError) Debug.LogWarning("Nola UI Toolkit: " + error.Message);
                    reportedDocumentError = true;
                }
            }
            foreach (var entry in elements)
                if (!next.ContainsKey(entry.Key)) dynamicLabels.Remove(entry.Value);
            elements = next;
        }
#endif

        private bool IsInput(Component component)
        {
            foreach (Type type in inputTypes)
            {
                if (type == null) continue;
#if IL2CPP
                var native = Il2CppType.From(type, false);
                if (native != null && component.GetComponentInParent(native)) return true;
#else
                if (component.GetComponentInParent(type)) return true;
#endif
            }
            return false;
        }

        private void ApplyOffline(TextComponent target, string text, float now)
        {
            string result;
            if (!offline.TryGetValue(text, out result))
            {
                // Selection and hover states can decorate a label after its translation was collected.
                string label = text.Trim(LabelMarkers);
                if (label != text && offline.TryGetValue(label, out result))
                {
                    int start = text.IndexOf(label, StringComparison.Ordinal);
                    result = text.Substring(0, start) + result + text.Substring(start + label.Length);
                }
                else
                {
                    if (now - target.ChangedAt < 0.2f || captured.Contains(text)) return;
                    foreach (char c in text)
                    {
                        if (!Char.IsLetter(c) && !Char.IsSurrogate(c)) continue;
                        captured.Add(text);
                        missing.Add(text);
                        break;
                    }
                    return;
                }
            }
            if (result == text) return;
            ApplyFont(target, result);
            target.Property.SetValue(target.Accessor ?? target.Object, result, null);
            if (target.Read() != result) { target.RestoreFont(); return; }
            target.Applied = result;
            if (!reportedApplication) Debug.Log("Nola applied offline translation to " + target.Property.DeclaringType.FullName);
            reportedApplication = true;
        }

        private string Observe(TextComponent target, float now)
        {
            string text = target.Read();
            if (target.Applied != null && text == target.Applied) return null;
            if (target.Original != text)
            {
                dynamicLabels.Remove(target);
                target.RestoreFont();
                target.Original = text;
                target.Applied = null;
                target.Revision = ++revision;
                target.ChangedAt = now;
                target.RequestedEpoch = -1;
            }
            if (String.IsNullOrWhiteSpace(text)) return null;
            if (offline == null) return text;
            if (target.Applied != null) dynamicLabels.Add(target);
            else ApplyOffline(target, text, now);
            return null;
        }

        // Some games assign the same source label in every Update, after the periodic scan.
        public void RefreshDynamicLabels()
        {
            foreach (TextComponent target in dynamicLabels)
            {
                try
                {
                    if (target.Applied != null && target.Read() == target.Original)
                        target.Property.SetValue(target.Accessor ?? target.Object, target.Applied, null);
                }
                catch { }
            }
        }

        private void RefreshConfig()
        {
            Message next = null;
            try
            {
                if (new FileInfo(configPath).Length <= 8192)
                {
                    using (var stream = File.OpenRead(configPath)) next = Read(stream);
                }
                Uri uri;
                if (next == null || !Uri.TryCreate(next.baseUrl, UriKind.Absolute, out uri) ||
                    uri.Scheme != "http" || uri.Host != "127.0.0.1" || uri.IsDefaultPort ||
                    uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "") next = null;
            }
            catch { next = null; }
            if (next != null && config != null && next.baseUrl == config.baseUrl) return;
            if (config != null) Detach();
            config = next;
            if (config != null)
            {
                originalRunInBackground = Application.runInBackground;
                Application.runInBackground = true;
            }
            nextControl = 0;
        }

        public void Detach()
        {
            if (config != null) Application.runInBackground = originalRunInBackground;
            foreach (TextComponent text in texts.Values) text.Restore();
            texts.Clear();
            pending.Clear();
            heartbeat = null;
            modeAcknowledgement = null;
            config = null;
            connection = null;
            mode = "stopped";
            epoch = -1;
            appliedEpoch = -1;
        }

        private void ApplyControl(Message control)
        {
            if (control.connection != null) connection = control.connection;
            if (connection == null) return;
            mode = control.mode;
            epoch = control.epoch;
            if (appliedEpoch == epoch || modeAcknowledgement != null) return;
            if (mode == "original" || mode == "stopped")
            {
                bool restored = true;
                foreach (TextComponent text in texts.Values) if (!text.Restore()) restored = false;
                if (!restored) return;
            }
            acknowledgementEpoch = epoch;
            modeAcknowledgement = Send("/mode-applied", new Message { epoch = epoch, mode = mode });
        }

        private static Type FindType(string name, string assemblyName)
        {
            foreach (Assembly assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                Type type = assembly.GetType(name, false);
                if (type != null) return type;
            }
            try { return Assembly.Load(assemblyName).GetType(name, false); }
            catch { return null; }
        }

        private void Scan(Type type, float now)
        {
            if (type == null) return;
            PropertyInfo property = type.GetProperty("text");
            if (property == null || !property.CanRead || !property.CanWrite) return;
            try
            {
#if IL2CPP
                var nativeType = Il2CppType.From(type, false);
                if (nativeType == null) return;
                var items = UnityObject.FindObjectsOfType(nativeType);
                MethodInfo cast = typeof(Il2CppObjectBase).GetMethod("TryCast").MakeGenericMethod(type);
#else
                var items = UnityObject.FindObjectsOfType(type);
#endif
                foreach (UnityObject item in items)
                {
                    try
                    {
                        if (!item) continue;
                        int id = item.GetInstanceID();
                        TextComponent target;
                        if (!texts.TryGetValue(id, out target) || target.Object != item)
                        {
#if IL2CPP
                            object accessor = cast.Invoke(item, null);
                            if (accessor == null) continue;
                            target = new TextComponent { Object = item, Accessor = accessor, Property = property };
#else
                            target = new TextComponent { Object = item, Property = property };
#endif
                            texts[id] = target;
                        }
                        if (offline != null && IsInput((Component)(target.Accessor ?? target.Object)))
                        {
                            dynamicLabels.Remove(target);
                            continue;
                        }
                        string text = Observe(target, now);
                        if (pending.Count >= 2 || target.RequestedEpoch == epoch || now - target.ChangedAt < 0.2f ||
                            text == null || text.Length > config.maxCharacters) continue;
                        target.RequestedEpoch = epoch;
                        var response = Send("/text", new Message { epoch = epoch, component = id.ToString(), revision = target.Revision, text = text });
                        pending.Add(new Pending { Target = target, Response = response, Epoch = epoch, Revision = target.Revision });
                    }
                    catch { }
                }
            }
            catch { }
        }

        private void ConsumeResults()
        {
            for (int index = pending.Count - 1; index >= 0; index--)
            {
                Pending request = pending[index];
                if (!request.Response.IsCompleted) continue;
                pending.RemoveAt(index);
                Message result = request.Response.Result;
                TextComponent target = request.Target;
                if (result == null && mode == "running" && request.Epoch == epoch && request.Revision == target.Revision)
                {
                    target.RequestedEpoch = -1;
                    target.ChangedAt = Time.realtimeSinceStartup + 1;
                }
                if (result == null || result.epoch != epoch || result.revision != target.Revision ||
                    mode != "running" || result.receipt == null || String.IsNullOrWhiteSpace(result.text)) continue;
                try
                {
                    if (target.Object && target.Read() == target.Original)
                    {
                        if (result.text == target.Original)
                        {
                            Send("/applied", new Message { epoch = epoch, component = result.component, revision = result.revision, receipt = result.receipt });
                            continue;
                        }
                        ApplyFont(target, result.text);
                        target.Property.SetValue(target.Accessor ?? target.Object, result.text, null);
                        if (target.Read() != result.text) { target.RestoreFont(); continue; }
                        target.Applied = result.text;
                        Send("/applied", new Message { epoch = epoch, component = result.component, revision = result.revision, receipt = result.receipt });
                    }
                }
                catch { try { target.RestoreFont(); } catch { } }
            }
        }

        private void ApplyFont(TextComponent target, string text)
        {
            if (batchMode) return;
            try
            {
                char glyph = '\0';
                foreach (char character in text)
                {
                    if (character >= 0x3040 && character <= 0x30ff || character >= 0x3400 && character <= 0x9fff ||
                        character >= 0xac00 && character <= 0xd7af) { glyph = character; break; }
                }
                if (glyph == '\0') return;
                object component = target.Accessor ?? target.Object;
                PropertyInfo property = component.GetType().GetProperty("font");
                if (property == null || !property.CanWrite) return;
                object original = property.GetValue(component, null);
                if (original == null) return;
                Type originalType = property.PropertyType;
                bool tmp = originalType.FullName == "TMPro.TMP_FontAsset";
                MethodInfo hasCharacter = originalType.GetMethod("HasCharacter", new[] { tmp ? typeof(int) : typeof(char) });
                if (hasCharacter == null) return;
                object glyphValue = tmp ? (object)(int)glyph : glyph;
                if ((bool)hasCharacter.Invoke(original, new[] { glyphValue })) return;
                string family = glyph >= 0xac00 ? "Malgun Gothic" : glyph <= 0x30ff ? "Yu Gothic" : "Microsoft YaHei";
                string key = (tmp ? "tmp:" : "ugui:") + family;
                object fallback;
                if (!fallbackFonts.TryGetValue(key, out fallback))
                {
                    // IL2CPP builds can retain TMP's system font factory but strip Font's overload.
                    if (tmp)
                    {
                        MethodInfo create = originalType.GetMethod("CreateFontAsset", new[] { typeof(string), typeof(string), typeof(int) });
                        try { fallback = create == null ? null : create.Invoke(null, new object[] { family, "Regular", 28 }); }
                        catch { fallback = null; }
                    }
                    if (fallback == null)
                    {
                        Type font = FindType("UnityEngine.Font", "UnityEngine.TextRenderingModule");
                        if (font == null) return;
                        MethodInfo open = font.GetMethod("CreateDynamicFontFromOSFont", new[] { typeof(string), typeof(int) });
                        if (open == null) return;
                        fallback = open.Invoke(null, new object[] { family, 28 });
                        if (tmp && fallback != null)
                        {
                            MethodInfo create = originalType.GetMethod("CreateFontAsset", new[] { font });
                            fallback = create == null ? null : create.Invoke(null, new[] { fallback });
                        }
                    }
                    fallbackFonts.Add(key, fallback);
                }
                if (fallback == null) return;
                property.SetValue(component, fallback, null);
                target.FontProperty = property;
                target.OriginalFont = original;
                target.AppliedFont = fallback;
            }
            catch { }
        }

        private Task<Message> Send(string route, Message payload)
        {
            string url = config.baseUrl + route;
            string currentConnection = connection;
            return Task.Run(delegate
            {
                try
                {
                    var request = (HttpWebRequest)WebRequest.Create(url);
                    request.AllowAutoRedirect = false;
                    request.Proxy = null;
                    request.Timeout = route == "/text" ? 30000 : 2000;
                    request.ReadWriteTimeout = request.Timeout;
                    if (currentConnection != null) request.Headers["X-Nola-Connection"] = currentConnection;
                    if (payload != null)
                    {
                        request.Method = "POST";
                        request.ContentType = "application/json";
                        using (var output = request.GetRequestStream()) new DataContractJsonSerializer(typeof(Message)).WriteObject(output, payload);
                    }
                    using (var response = request.GetResponse())
                    using (Stream input = response.GetResponseStream())
                    {
                        if (route == "/applied" || route == "/mode-applied") return new Message();
                        return input == null ? null : Read(input);
                    }
                }
                catch { return null; }
            });
        }

        private static Message Read(Stream stream)
        {
            return (Message)new DataContractJsonSerializer(typeof(Message)).ReadObject(stream);
        }

    }
}
