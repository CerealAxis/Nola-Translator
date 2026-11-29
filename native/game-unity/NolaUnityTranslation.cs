using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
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
    [BepInPlugin("app.nolatranslator.game", "Nola Game Translation", "1.0.0")]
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

        public TranslationClient(string gameDirectory)
        {
            configPath = Path.Combine(gameDirectory, ".nola-unity", "session.json");
        }

        public void Tick(float now)
        {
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
            var expired = new List<int>();
            foreach (var entry in texts) if (!entry.Value.Object) expired.Add(entry.Key);
            foreach (int id in expired) texts.Remove(id);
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
                            if (texts.Count >= 1024) continue;
#if IL2CPP
                            object accessor = cast.Invoke(item, null);
                            if (accessor == null) continue;
                            target = new TextComponent { Object = item, Accessor = accessor, Property = property };
#else
                            target = new TextComponent { Object = item, Property = property };
#endif
                            texts[id] = target;
                        }
                        string text = target.Read();
                        if (target.Applied != null && text == target.Applied) continue;
                        if (target.Original != text)
                        {
                            target.RestoreFont();
                            target.Original = text;
                            target.Applied = null;
                            target.Revision = ++revision;
                            target.ChangedAt = now;
                            target.RequestedEpoch = -1;
                        }
                        if (pending.Count >= 2 || target.RequestedEpoch == epoch || now - target.ChangedAt < 0.2f ||
                            String.IsNullOrWhiteSpace(text) || text.Length > config.maxCharacters) continue;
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
            if (Application.isBatchMode) return;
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
                    Type font = FindType("UnityEngine.Font", "UnityEngine.TextRenderingModule");
                    if (font == null) return;
                    MethodInfo open = font.GetMethod("CreateDynamicFontFromOSFont", new[] { typeof(string), typeof(int) });
                    if (open == null) return;
                    fallback = open.Invoke(null, new object[] { family, 28 });
                    if (tmp && fallback != null)
                    {
                        MethodInfo create = originalType.GetMethod("CreateFontAsset", new[] { typeof(string), typeof(string), typeof(int) });
                        object sourceFont = fallback;
                        try { fallback = create == null ? null : create.Invoke(null, new object[] { family, "Regular", 28 }); }
                        catch { fallback = null; }
                        if (fallback == null)
                        {
                            create = originalType.GetMethod("CreateFontAsset", new[] { font });
                            fallback = create == null ? null : create.Invoke(null, new[] { sourceFont });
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
