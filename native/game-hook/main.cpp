#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <filesystem>
#include <iostream>
#include <string>
#include <mutex>
#include <sstream>
#include <cassert>
#include <type_traits>

// LunaHost ABI at LunaTranslator revision 31b502ebf34c35d27276a3d5aaf58ca7b45f0f3b.
struct ThreadParam { DWORD processId; uint64_t addr, ctx, ctx2; };
static_assert(sizeof(ThreadParam) == 32);
static std::mutex outputMutex;
static DWORD targetPid;
static std::string utf8(const std::wstring &value) {
    if (value.empty()) return {};
    int size = WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(), nullptr, 0, nullptr, nullptr);
    std::string result(size, '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(), result.data(), size, nullptr, nullptr);
    return result;
}
static std::wstring wide(const std::string &value) {
    int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), (int)value.size(), nullptr, 0);
    std::wstring result(size, L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), (int)value.size(), result.data(), size);
    return result;
}
static std::string quote(const std::string &value) {
    std::string result = "\"";
    const char *hex = "0123456789abcdef";
    for (unsigned char c : value) {
        if (c == '"' || c == '\\') { result += '\\'; result += c; }
        else if (c < 32) { result += "\\u00"; result += hex[c >> 4]; result += hex[c & 15]; }
        else result += c;
    }
    return result + '"';
}
static void emit(const std::string &body) { std::lock_guard<std::mutex> lock(outputMutex); std::cout << '{' << body << "}\n" << std::flush; }
static void error(const char *code) { emit("\"type\":\"error\",\"code\":" + quote(code)); }
static std::string threadId(ThreadParam tp) {
    std::ostringstream value; value << tp.processId << ':' << std::hex << tp.addr << ':' << tp.ctx << ':' << tp.ctx2; return value.str();
}
#include "advanced.h"
static void (*insertHook)(DWORD, const wchar_t *);
static void *(*allocateHostString)(const wchar_t *);
static std::atomic_bool commandReady{false};

static void connected(DWORD pid) {
    // A parser rejection is a side-effect-free round trip through the injected DLL's command loop.
    // Luna's pipe connection, LoadLibrary return and early GDI callbacks can all precede that loop.
    if (pid == targetPid) insertHook(pid, L"NOLA_COMMAND_PROBE");
}
static void disconnected(DWORD pid) { if (pid == targetPid) { commandReady = false; emit("\"type\":\"disconnected\""); } }
static void created(const wchar_t *code, const char *name, ThreadParam tp, bool embed) {
    if (tp.processId == targetPid && embed) { std::lock_guard<std::mutex> lock(embedMutex); if (capable.size() < 256) capable[threadId(tp)] = tp; }
    if (tp.processId == targetPid) emit("\"type\":\"thread\",\"id\":" + quote(threadId(tp)) + ",\"name\":" + quote(name ? name : "") + ",\"code\":" + quote(utf8(code ? code : L"")) + ",\"embed\":" + (embed ? "true" : "false"));
}
static void removed(const wchar_t *, const char *, ThreadParam tp) {
    if (tp.processId != targetPid) return;
    const auto id = threadId(tp);
    {
        std::lock_guard<std::mutex> lock(embedMutex);
        capable.erase(id);
        if (enabled == id) { enabled.clear(); token.clear(); }
    }
    emit("\"type\":\"remove\",\"id\":" + quote(id));
}
static void text(const wchar_t *, const char *, ThreadParam tp, const wchar_t *value) {
    if (tp.processId != targetPid || !value) return;
    std::wstring bounded(value);
    if (bounded.size() > 16000) { error("textTooLong"); return; }
    emit("\"type\":\"text\",\"id\":" + quote(threadId(tp)) + ",\"text\":" + quote(utf8(bounded)));
}
static void info(int, const wchar_t *message) {
    if (!message) return;
    if (wcscmp(message, L"NOLA_INVALID_HOOK") == 0) {
        if (!commandReady.exchange(true)) {
            emit("\"type\":\"ready\"");
            emit("\"type\":\"connected\"");
        } else error("invalidHook");
    } else if (commandReady) {
        constexpr wchar_t prefix[] = L"NOLA_INSERT_FAILED ";
        constexpr size_t length = sizeof(prefix) / sizeof(wchar_t) - 1;
        if (wcsncmp(message, prefix, length) == 0)
            emit("\"type\":\"insertFailed\",\"code\":" + quote(utf8(message + length)));
    }
}
static void inserted(DWORD pid, uint64_t address, const wchar_t *code) {
    if (pid != targetPid || !code) return;
    std::ostringstream hex; hex << std::hex << address;
    emit("\"type\":\"inserted\",\"address\":" + quote(hex.str()) + ",\"code\":" + quote(utf8(code)));
}

static wchar_t *i18n(const wchar_t *key) {
    // Return tagged diagnostic strings through Luna's allocator, including when attaching to a previously localized DLL.
    if (wcscmp(key, L"特殊码无效") == 0) return static_cast<wchar_t *>(allocateHostString(L"NOLA_INVALID_HOOK"));
    if (wcscmp(key, L"钩子注入失败 %s") == 0) return static_cast<wchar_t *>(allocateHostString(L"NOLA_INSERT_FAILED %s"));
    return nullptr;
}
static void emulator(const wchar_t *, const wchar_t *, const wchar_t *) {}

struct LunaHostApi {
    void (*start)(decltype(&connected), decltype(&disconnected), decltype(&created),
                  decltype(&removed), decltype(&text), decltype(&info), decltype(&inserted),
                  decltype(&embed), decltype(&i18n), decltype(&emulator));
    void (*connect)(DWORD);
    void (*detach)(DWORD);
    bool (*needsInject)(DWORD);
    void (*settings)(int, int, int, int, bool);
    void (*insertHook)(DWORD, const wchar_t *);
    void (*useEmbed)(ThreadParam, bool);
    void (*respond)(ThreadParam, LPCWSTR, LPCWSTR);
    void (*configure)(DWORD, UINT32, UINT8, bool, wchar_t *, int, bool, bool, bool, float, bool, LPCWSTR);
    decltype(allocateHostString) allocString;
};

static std::filesystem::path helperDirectory() {
    wchar_t path[32768];
    const auto length = GetModuleFileNameW(nullptr, path, _countof(path));
    if (!length || length == _countof(path)) return {};
    return std::filesystem::path(path).parent_path();
}

static bool loadLunaHost(const std::filesystem::path &root, LunaHostApi &api) {
    if (root.empty()) return false;
    const auto name = sizeof(void *) == 8 ? L"LunaHost64.dll" : L"LunaHost32.dll";
    const auto host = LoadLibraryExW((root / name).c_str(), nullptr,
                                    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!host) return false;
    auto bind = [host](auto &function, const char *symbol) {
        function = reinterpret_cast<std::remove_reference_t<decltype(function)>>(GetProcAddress(host, symbol));
        return function != nullptr;
    };
    const bool ready = bind(api.start, "Luna_Start")
        && bind(api.connect, "Luna_ConnectProcess")
        && bind(api.detach, "Luna_DetachProcess")
        && bind(api.needsInject, "Luna_CheckIfNeedInject")
        && bind(api.settings, "Luna_Settings")
        && bind(api.insertHook, "Luna_InsertHookCode")
        && bind(api.useEmbed, "Luna_UseEmbed")
        && bind(api.respond, "Luna_EmbedCallback")
        && bind(api.configure, "Luna_SettingsEx")
        && bind(api.allocString, "Luna_AllocString");
    if (!ready) FreeLibrary(host);
    return ready;
}

int wmain(int argc, wchar_t **argv) {
    if (argc == 2 && std::wstring(argv[1]) == L"--self-test") {
        if (quote("a\n\"\\") != "\"a\\u000a\\\"\\\\\"" || wide(utf8(L"日本語")) != L"日本語") return 1;
        LunaHostApi api{};
        if (!loadLunaHost(helperDirectory(), api)) { error("hookUnavailable"); return 4; }
        emit("\"type\":\"selfTest\",\"ok\":true"); return 0;
    }
    if (argc < 3) return 2;
    const HWND window = reinterpret_cast<HWND>(_wcstoui64(argv[2], nullptr, 10));
    if (!IsWindow(window) || !GetWindowThreadProcessId(window, &targetPid) || targetPid == GetCurrentProcessId()) { error("targetUnavailable"); return 3; }
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, targetPid);
    if (!process) { error("permissionDenied"); return 3; }
    FILETIME started, ended, kernel, user;
    wchar_t executable[32768]; DWORD executableSize = 32768;
    BOOL wow64 = FALSE;
    if (!GetProcessTimes(process, &started, &ended, &kernel, &user) || !QueryFullProcessImageNameW(process, 0, executable, &executableSize) || !IsWow64Process(process, &wow64)) { CloseHandle(process); error("targetUnavailable"); return 3; }
    const uint64_t startTime = (uint64_t(started.dwHighDateTime) << 32) | started.dwLowDateTime;
    SYSTEM_INFO system; GetNativeSystemInfo(&system);
    const bool target64 = system.wProcessorArchitecture == PROCESSOR_ARCHITECTURE_AMD64 && !wow64;
    if (std::wstring(argv[1]) == L"--probe") {
        emit("\"type\":\"target\",\"pid\":" + std::to_string(targetPid) + ",\"started\":" + quote(std::to_string(startTime)) + ",\"architecture\":" + quote(target64 ? "x64" : "x86") + ",\"executable\":" + quote(utf8(executable)));
        CloseHandle(process); return 0;
    }
    if ((argc != 5 && argc != 6) || std::wstring(argv[1]) != L"--attach" || targetPid != wcstoul(argv[3], nullptr, 10) || startTime != _wcstoui64(argv[4], nullptr, 10) || target64 != (sizeof(void *) == 8)) { CloseHandle(process); error("targetChanged"); return 3; }
    const std::wstring encoding = argc == 6 ? argv[5] : L"932";
    if (encoding != L"932" && encoding != L"936" && encoding != L"950" && encoding != L"65001") { CloseHandle(process); error("unsupportedHookCodePage"); return 3; }
    const auto root = helperDirectory();
    const wchar_t *hookName = sizeof(void *) == 8 ? L"LunaHook64.dll" : L"LunaHook32.dll";
    LunaHostApi api{};
    if (!loadLunaHost(root, api)) { error("hookUnavailable"); CloseHandle(process); return 4; }
    allocateHostString = api.allocString;
    insertHook = api.insertHook;
    api.start(connected, disconnected, created, removed, text, info, inserted, embed, i18n, emulator);
    api.settings(100, std::stoi(encoding), 16384, 16384, true);
    api.connect(targetPid);
    if (api.needsInject(targetPid)) {
        HANDLE injectable = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_WRITE | PROCESS_VM_READ, FALSE, targetPid);
        if (!injectable) { error("permissionDenied"); api.detach(targetPid); CloseHandle(process); return 5; }
        const std::wstring path = (root / hookName).wstring();
        const size_t bytes = (path.size() + 1) * sizeof(wchar_t);
        void *remote = VirtualAllocEx(injectable, nullptr, bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        HANDLE thread = nullptr;
        if (remote && WriteProcessMemory(injectable, remote, path.c_str(), bytes, nullptr)) thread = CreateRemoteThread(injectable, nullptr, 0, reinterpret_cast<LPTHREAD_START_ROUTINE>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "LoadLibraryW")), remote, 0, nullptr);
        const bool completed = thread && WaitForSingleObject(thread, 5000) == WAIT_OBJECT_0;
        DWORD loaded = 0; if (completed) GetExitCodeThread(thread, &loaded);
        // A timed-out loader may still read its argument; never free it underneath that thread.
        if (remote && (!thread || completed)) VirtualFreeEx(injectable, remote, 0, MEM_RELEASE);
        if (thread) CloseHandle(thread); CloseHandle(injectable);
        if (!completed || !loaded) { error(thread && !completed ? "injectionTimeout" : "injectionFailed"); api.detach(targetPid); CloseHandle(process); return 5; }
    }
    unsigned mode = 0, scale = 100, charset = 0, clear = 0;
    std::wstring font;
    std::thread search;
    std::string command;
    while (std::getline(std::cin, command)) {
        if (command == "stop") break;
        if (WaitForSingleObject(process, 0) == WAIT_OBJECT_0) break;
        if (!commandReady) { error("hookUnavailable"); continue; }
        if (command.size() > 16384) { error("invalidCommand"); break; }
        if (command.rfind("hook\t", 0) == 0) {
            const auto code = wide(command.substr(5));
            if (code.empty() || code.size() > 400 || code.find_first_of(L"\r\n\t") != std::wstring::npos) { error("invalidCommand"); continue; }
            insertHook(targetPid, code.c_str());
        } else if (command == "cancelSearch") {
            cancelled = true;
            if (search.joinable()) search.join();
        } else if (command.rfind("search\t", 0) == 0) {
            auto sep = command.find('\t', 7);
            if (sep == std::string::npos) continue;
            unsigned seconds = strtoul(command.substr(7, sep - 7).c_str(), nullptr, 10);
            auto query = decodeHex(command.substr(sep + 1));
            if (seconds < 1 || seconds > 120 || query.empty() || query.size() > 256) { error("invalidCommand"); continue; }
            cancelled = true;
            if (search.joinable()) search.join();
            cancelled = false;
            search = std::thread(searchText, query, seconds);
        } else if (command.rfind("style\t", 0) == 0) {
            std::istringstream input(command.substr(6));
            unsigned newMode, newScale, newCharset, newClear;
            std::string family;
            if (!(input >> newMode >> newScale >> newCharset >> newClear) || newMode > 3 || newScale < 50 || newScale > 200 || newCharset > 255 || newClear > 1) { error("invalidCommand"); continue; }
            input >> family;
            auto decoded = decodeHex(family);
            if (decoded.size() > 90) { error("invalidCommand"); continue; }
            mode = newMode; scale = newScale; charset = newCharset; clear = newClear; font = decoded;
        } else if (command.rfind("enable\t", 0) == 0) {
            auto sep = command.find('\t', 7);
            if (sep == std::string::npos) continue;
            auto id = command.substr(sep + 1);
            auto wait = strtoul(command.substr(7, sep - 7).c_str(), nullptr, 10);
            std::lock_guard<std::mutex> lock(embedMutex);
            if (wait > 3000 || (!id.empty() && !capable.count(id))) { error("threadUnavailable"); continue; }
            if (capable.count(enabled)) api.useEmbed(capable.at(enabled), false);
            enabled = id; token.clear(); waitMs = wait;
            if (!id.empty()) {
                api.configure(targetPid, wait, static_cast<UINT8>(charset), charset != 0, font.data(), mode, true, clear != 0, scale != 100, scale / 100.f, false, L"");
                api.useEmbed(capable.at(id), true);
            }
        } else if (command.rfind("reply\t", 0) == 0) {
            auto sep = command.find('\t', 6);
            if (sep == std::string::npos) continue;
            std::lock_guard<std::mutex> lock(embedMutex);
            if (command.substr(6, sep - 6) != token || GetTickCount64() >= deadline || !capable.count(enabled)) continue;
            auto translation = decodeHex(command.substr(sep + 1));
            if (!translation.empty() && translation.size() < 1000 && translation.find(L'\0') == std::wstring::npos)
                api.respond(capable.at(enabled), original.c_str(), translation.c_str());
            token.clear();
        }
    }
    cancelled = true; if (search.joinable()) search.join();
    api.detach(targetPid); CloseHandle(process);
    // LunaHost owns callback threads until process exit; unloading it can race those callbacks.
    return 0;
}
